import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { YoutubeTranscript } from "@danielxceron/youtube-transcript";

const transcriptSegmentSchema = z.object({
  text: z.string(),
  offset: z.number(),
  duration: z.number(),
});

export const youtubeTranscriptTool = createTool({
  id: "youtube-transcript-tool",
  description:
    "Fetches the transcript and metadata from a YouTube video URL. Use this tool when you receive a YouTube video URL to get the full transcript with timestamps for analysis.",
  inputSchema: z.object({
    videoUrl: z
      .string()
      .describe("The YouTube video URL to fetch the transcript from"),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    videoId: z.string().optional(),
    videoUrl: z.string(),
    transcript: z.array(transcriptSegmentSchema).optional(),
    fullText: z.string().optional(),
    metadata: z
      .object({
        title: z.string().optional(),
        description: z.string().optional(),
        channelTitle: z.string().optional(),
        publishedAt: z.string().optional(),
        viewCount: z.string().optional(),
        likeCount: z.string().optional(),
        duration: z.string().optional(),
      })
      .optional(),
    error: z.string().optional(),
  }),
  execute: async ({ context, mastra }) => {
    const logger = mastra?.getLogger();
    const { videoUrl } = context;

    logger?.info("🎬 [YouTubeTranscript] Starting transcript fetch", {
      videoUrl,
    });

    try {
      const videoId = extractVideoId(videoUrl);
      if (!videoId) {
        logger?.error("❌ [YouTubeTranscript] Invalid YouTube URL", {
          videoUrl,
        });
        return {
          success: false,
          videoUrl,
          error: "Invalid YouTube URL. Please provide a valid YouTube video URL.",
        };
      }

      logger?.info("📝 [YouTubeTranscript] Extracted video ID", { videoId });

      let metadata: any = {};
      const youtubeApiKey = process.env.YOUTUBE_API_KEY;

      if (youtubeApiKey) {
        logger?.info("🔑 [YouTubeTranscript] Fetching video metadata from YouTube API");
        try {
          const metadataResponse = await fetch(
            `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${videoId}&key=${youtubeApiKey}`
          );
          const metadataData = await metadataResponse.json();

          if (metadataData.items && metadataData.items.length > 0) {
            const item = metadataData.items[0];
            metadata = {
              title: item.snippet?.title,
              description: item.snippet?.description,
              channelTitle: item.snippet?.channelTitle,
              publishedAt: item.snippet?.publishedAt,
              viewCount: item.statistics?.viewCount,
              likeCount: item.statistics?.likeCount,
              duration: item.contentDetails?.duration,
            };
            logger?.info("✅ [YouTubeTranscript] Metadata fetched successfully", {
              title: metadata.title,
            });
          }
        } catch (metaError) {
          logger?.warn("⚠️ [YouTubeTranscript] Failed to fetch metadata", {
            error: metaError instanceof Error ? metaError.message : String(metaError),
          });
        }
      } else {
        logger?.warn("⚠️ [YouTubeTranscript] No YouTube API key found, skipping metadata fetch");
      }

      logger?.info("📜 [YouTubeTranscript] Fetching transcript...");
      const transcript = await YoutubeTranscript.fetchTranscript(videoId);

      if (!transcript || transcript.length === 0) {
        logger?.error("❌ [YouTubeTranscript] No transcript available");
        return {
          success: false,
          videoId,
          videoUrl,
          metadata,
          error: "No transcript available for this video. The video may not have captions.",
        };
      }

      const formattedTranscript = transcript.map((segment) => ({
        text: segment.text,
        offset: segment.offset,
        duration: segment.duration,
      }));

      const fullText = transcript.map((segment) => segment.text).join(" ");

      logger?.info("✅ [YouTubeTranscript] Transcript fetched successfully", {
        segmentCount: formattedTranscript.length,
        textLength: fullText.length,
      });

      return {
        success: true,
        videoId,
        videoUrl,
        transcript: formattedTranscript,
        fullText,
        metadata,
      };
    } catch (error) {
      logger?.error("❌ [YouTubeTranscript] Error fetching transcript", {
        error: error instanceof Error ? error.message : String(error),
      });

      return {
        success: false,
        videoUrl,
        error: error instanceof Error ? error.message : "Failed to fetch transcript",
      };
    }
  },
});

function extractVideoId(url: string): string | null {
  const patterns = [
    /(?:youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/,
    /(?:youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
    /(?:youtube\.com\/v\/)([a-zA-Z0-9_-]{11})/,
    /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
    /(?:youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match && match[1]) {
      return match[1];
    }
  }

  if (/^[a-zA-Z0-9_-]{11}$/.test(url)) {
    return url;
  }

  return null;
}
