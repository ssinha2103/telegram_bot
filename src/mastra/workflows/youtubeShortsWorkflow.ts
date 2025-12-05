import { createStep, createWorkflow } from "../inngest";
import { z } from "zod";
import { youtubeShortsAgent } from "../agents/youtubeShortsAgent";

const processWithAgent = createStep({
  id: "process-youtube-url",
  description:
    "Processes the YouTube URL using the AI agent to analyze the video and generate Shorts recommendations",
  inputSchema: z.object({
    message: z.string().describe("The user message containing YouTube URL"),
    chatId: z.number().describe("Telegram chat ID for sending response"),
    userName: z.string().optional().describe("Username of the sender"),
  }),
  outputSchema: z.object({
    agentResponse: z.string(),
    chatId: z.number(),
  }),
  execute: async ({ inputData, mastra }) => {
    const logger = mastra?.getLogger();
    logger?.info("🚀 [Step 1] Processing YouTube URL with agent...", {
      message: inputData.message,
      chatId: inputData.chatId,
      userName: inputData.userName,
    });

    try {
      const response = await youtubeShortsAgent.generateLegacy(
        [{ role: "user", content: inputData.message }],
        {
          maxSteps: 5,
        }
      );

      logger?.info("✅ [Step 1] Agent processing complete", {
        responseLength: response.text?.length || 0,
      });

      return {
        agentResponse: response.text || "I couldn't process your request. Please try again with a valid YouTube URL.",
        chatId: inputData.chatId,
      };
    } catch (error) {
      logger?.error("❌ [Step 1] Agent processing failed", {
        error: error instanceof Error ? error.message : String(error),
      });

      return {
        agentResponse: `Sorry, I encountered an error processing your request: ${error instanceof Error ? error.message : "Unknown error"}. Please try again.`,
        chatId: inputData.chatId,
      };
    }
  },
});

const sendToTelegram = createStep({
  id: "send-to-telegram",
  description: "Sends the agent's response back to the Telegram chat",
  inputSchema: z.object({
    agentResponse: z.string(),
    chatId: z.number(),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    messageId: z.number().optional(),
    error: z.string().optional(),
  }),
  execute: async ({ inputData, mastra }) => {
    const logger = mastra?.getLogger();
    const { agentResponse, chatId } = inputData;

    logger?.info("📤 [Step 2] Sending response to Telegram...", {
      chatId,
      responseLength: agentResponse.length,
    });

    const telegramToken = process.env.TELEGRAM_BOT_TOKEN;

    if (!telegramToken) {
      logger?.error("❌ [Step 2] TELEGRAM_BOT_TOKEN not found");
      return {
        success: false,
        error: "Telegram bot token not configured",
      };
    }

    try {
      const maxLength = 4096;
      const messages = splitMessage(agentResponse, maxLength);

      let lastMessageId: number | undefined;

      for (let i = 0; i < messages.length; i++) {
        const response = await fetch(
          `https://api.telegram.org/bot${telegramToken}/sendMessage`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              chat_id: chatId,
              text: messages[i],
              parse_mode: "Markdown",
            }),
          }
        );

        const result = await response.json();

        if (!result.ok) {
          const retryResponse = await fetch(
            `https://api.telegram.org/bot${telegramToken}/sendMessage`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                chat_id: chatId,
                text: messages[i],
              }),
            }
          );

          const retryResult = await retryResponse.json();

          if (!retryResult.ok) {
            logger?.error("❌ [Step 2] Failed to send Telegram message", {
              error: retryResult.description,
            });
            return {
              success: false,
              error: retryResult.description || "Failed to send message",
            };
          }

          lastMessageId = retryResult.result?.message_id;
        } else {
          lastMessageId = result.result?.message_id;
        }

        logger?.info(`✅ [Step 2] Sent message part ${i + 1}/${messages.length}`, {
          messageId: lastMessageId,
        });
      }

      logger?.info("✅ [Step 2] All messages sent successfully to Telegram");

      return {
        success: true,
        messageId: lastMessageId,
      };
    } catch (error) {
      logger?.error("❌ [Step 2] Error sending Telegram message", {
        error: error instanceof Error ? error.message : String(error),
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to send message",
      };
    }
  },
});

function splitMessage(text: string, maxLength: number): string[] {
  if (text.length <= maxLength) {
    return [text];
  }

  const messages: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      messages.push(remaining);
      break;
    }

    let splitIndex = remaining.lastIndexOf("\n\n", maxLength);
    if (splitIndex === -1 || splitIndex < maxLength / 2) {
      splitIndex = remaining.lastIndexOf("\n", maxLength);
    }
    if (splitIndex === -1 || splitIndex < maxLength / 2) {
      splitIndex = remaining.lastIndexOf(" ", maxLength);
    }
    if (splitIndex === -1) {
      splitIndex = maxLength;
    }

    messages.push(remaining.substring(0, splitIndex));
    remaining = remaining.substring(splitIndex).trim();
  }

  return messages;
}

export const youtubeShortsWorkflow = createWorkflow({
  id: "youtube-shorts-workflow",
  inputSchema: z.object({
    message: z.string().describe("The user message containing YouTube URL"),
    chatId: z.number().describe("Telegram chat ID for sending response"),
    userName: z.string().optional().describe("Username of the sender"),
  }) as any,
  outputSchema: z.object({
    success: z.boolean(),
    messageId: z.number().optional(),
    error: z.string().optional(),
  }),
})
  .then(processWithAgent as any)
  .then(sendToTelegram as any)
  .commit();
