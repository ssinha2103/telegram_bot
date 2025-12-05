import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { GoogleGenerativeAI } from "@google/generative-ai";

const clipSchema = z.object({
  clip_label: z.string(),
  start_time: z.string(),
  end_time: z.string(),
  why_engaging: z.string(),
  hook_text: z.string(),
  editing_notes: z.array(z.string()),
  captions: z.array(z.string()),
  youtube_metadata: z.object({
    title: z.string(),
    description: z.string(),
    tags: z.array(z.string()),
  }),
  upload_preparation: z.object({
    file_path: z.string(),
    visibility: z.string(),
    schedule_time: z.string(),
  }),
});

export const analyzeClipsTool = createTool({
  id: "analyze-clips-tool",
  description:
    "Analyzes a YouTube video transcript using Gemini AI to identify viral-worthy moments for YouTube Shorts. Use this tool after fetching the transcript to get clip recommendations.",
  inputSchema: z.object({
    transcript: z.string().describe("The full transcript text from the YouTube video"),
    videoTitle: z.string().optional().describe("The title of the video"),
    videoUrl: z.string().describe("The original YouTube video URL"),
    channelName: z.string().optional().describe("The channel name"),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    videoSummary: z.string().optional(),
    clips: z.array(clipSchema).optional(),
    error: z.string().optional(),
  }),
  execute: async ({ context, mastra }) => {
    const logger = mastra?.getLogger();
    const { transcript, videoTitle, videoUrl, channelName } = context;

    logger?.info("🎯 [AnalyzeClips] Starting clip analysis with Gemini", {
      transcriptLength: transcript.length,
      videoTitle,
    });

    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!apiKey) {
      logger?.error("❌ [AnalyzeClips] GOOGLE_GENERATIVE_AI_API_KEY not found");
      return {
        success: false,
        error: "Gemini API key not configured. Please add GOOGLE_GENERATIVE_AI_API_KEY to your secrets.",
      };
    }

    try {
      const genAI = new GoogleGenerativeAI(apiKey);
      const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });

      const prompt = `You are an expert content repurposing specialist. Analyze this YouTube video transcript and identify 3-10 viral-worthy moments for YouTube Shorts.

VIDEO INFO:
- Title: ${videoTitle || "Unknown"}
- Channel: ${channelName || "Unknown"}
- URL: ${videoUrl}

TRANSCRIPT:
${transcript.substring(0, 50000)}

INSTRUCTIONS:
1. Find 3-10 highly engaging segments (15-60 seconds each, prefer 30-45 seconds)
2. Look for:
   - Clear hooks in first 1-3 seconds (surprising statements, bold claims, intriguing questions)
   - Complete ideas with setup → payoff
   - Emotional charge: surprising, funny, controversial (within guidelines), inspiring, practical
   - Quotable moments that stand alone
3. AVOID segments that:
   - Depend on previous context
   - Have long pauses or filler words
   - Are mostly silence or technical discussion

For each clip, provide a JSON object with this exact structure:
{
  "videoSummary": "Brief 2-3 sentence summary of the video",
  "clips": [
    {
      "clip_label": "Clip 1",
      "start_time": "HH:MM:SS",
      "end_time": "HH:MM:SS",
      "why_engaging": "1-2 sentence explanation of why this moment is engaging",
      "hook_text": "8-10 word hook for on-screen text",
      "editing_notes": [
        "Crop to 9:16 with speaker centered",
        "Add hook_text at top for first 3 seconds",
        "Use dynamic subtitles synced to audio"
      ],
      "captions": [
        "Caption line 1 with KEY words in CAPS",
        "Caption line 2"
      ],
      "youtube_metadata": {
        "title": "Max 60 char title with strong hook",
        "description": "2-4 lines summary\\n\\nWatch full video: ${videoUrl}\\n\\n#shorts #podcast #topic",
        "tags": ["tag1", "tag2", "tag3", "up to 20 tags"]
      },
      "upload_preparation": {
        "file_path": "outputs/video_clip1_short.mp4",
        "visibility": "public",
        "schedule_time": "Suggest optimal time like 7pm local"
      }
    }
  ]
}

IMPORTANT: Return ONLY valid JSON, no markdown code blocks or extra text.`;

      logger?.info("📤 [AnalyzeClips] Sending request to Gemini...");

      const result = await model.generateContent(prompt);
      const response = await result.response;
      const text = response.text();

      logger?.info("📥 [AnalyzeClips] Received response from Gemini", {
        responseLength: text.length,
      });

      let cleanedText = text.trim();
      if (cleanedText.startsWith("```json")) {
        cleanedText = cleanedText.slice(7);
      }
      if (cleanedText.startsWith("```")) {
        cleanedText = cleanedText.slice(3);
      }
      if (cleanedText.endsWith("```")) {
        cleanedText = cleanedText.slice(0, -3);
      }
      cleanedText = cleanedText.trim();

      let parsedResponse;
      try {
        parsedResponse = JSON.parse(cleanedText);
      } catch (parseError) {
        logger?.error("❌ [AnalyzeClips] Failed to parse Gemini response as JSON", {
          error: parseError instanceof Error ? parseError.message : String(parseError),
          rawText: cleanedText.substring(0, 500),
        });
        return {
          success: false,
          error: "Failed to parse AI response. The model returned invalid JSON.",
        };
      }

      logger?.info("✅ [AnalyzeClips] Successfully analyzed video", {
        clipCount: parsedResponse.clips?.length || 0,
      });

      return {
        success: true,
        videoSummary: parsedResponse.videoSummary,
        clips: parsedResponse.clips || [],
      };
    } catch (error) {
      logger?.error("❌ [AnalyzeClips] Error during Gemini analysis", {
        error: error instanceof Error ? error.message : String(error),
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to analyze transcript with Gemini",
      };
    }
  },
});
