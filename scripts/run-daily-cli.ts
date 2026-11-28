import dotenv from 'dotenv';
import { runDailyPipelineBlocking } from '../server/pipeline.js';

dotenv.config();

async function main() {
  console.log('[ASET CLI] Starting autonomous daily Top 2 stock market stories video & YouTube job...');
  const result = await runDailyPipelineBlocking('scheduled');

  for (const log of result.logs) {
    console.log(`[${log.step}] ${log.message}`);
  }

  if (result.status === 'failed') {
    console.error('[ASET CLI] Pipeline failed:', result.errorMessage);
    process.exit(1);
  }

  console.log('[ASET CLI] Completed successfully!');
  if (result.videoFilename) {
    console.log(`[ASET CLI] Video file: data/videos/${result.videoFilename}`);
  }
  if (result.youtubeUrl) {
    console.log(`[ASET CLI] Published YouTube URL: ${result.youtubeUrl}`);
  }
}

main().catch((err) => {
  console.error('[ASET CLI] Fatal error:', err);
  process.exit(1);
});
