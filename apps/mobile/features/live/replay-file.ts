import { File, Paths } from 'expo-file-system';

/** Saves the finished transmission before playback. The phone cannot play the streamed file directly. */
export async function downloadReplay(
  url: string,
  id: string,
  signal: AbortSignal,
  onProgress?: (percent: number | null) => void,
): Promise<string> {
  const destination = new File(Paths.cache, `situ-replay-${id}.mp4`);
  const file = await File.downloadFileAsync(url, destination, {
    idempotent: true,
    signal,
    onProgress: ({ bytesWritten, totalBytes }) => {
      onProgress?.(totalBytes > 0 ? Math.min(99, Math.round((bytesWritten / totalBytes) * 100)) : null);
    },
  });
  return file.uri;
}
