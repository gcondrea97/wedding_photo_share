import { execFile } from 'node:child_process';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import type { LocalStorage } from '../storage/local.ts';

const exec = promisify(execFile);
sharp.concurrency(2);
sharp.cache({ memory: 32, files: 0, items: 32 });
const maxPixels = 40_000_000;
const movInput = ['-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0'];

export class InvalidMedia extends Error {}

async function run(command: string, args: string[], signal: AbortSignal, timeout: number) {
  try {
    return await exec(command, args, { signal, timeout, killSignal: 'SIGKILL', maxBuffer: 512 * 1024 });
  } catch (error) {
    // Decoder messages can include file paths and uploaded metadata. Keep them out of logs.
    if (signal.aborted) throw signal.reason;
    const failure = error as { code?: string | number; stderr?: string };
    if (typeof failure.code === 'number' && /invalid data|moov atom not found|corrupt|decoding stream|invalid input|unsupported feature/i.test(failure.stderr ?? '')) {
      throw new InvalidMedia('Media could not be decoded.', { cause: error });
    }
    throw new Error(`${command} did not complete successfully.`, { cause: error });
  }
}

async function makePhoto(source: string, preview: string, thumbnail: string, format: string, work: string, signal: AbortSignal) {
  let input = source;
  if (format === 'image/heic' || format === 'image/heif') {
    await run('heif-convert', [source, join(work, 'decoded.png')], signal, 30_000);
    const decoded = (await readdir(work)).filter((name) => /^decoded(?:-\d+)?\.png$/.test(name))
      .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }))[0];
    if (!decoded) throw new InvalidMedia('HEIC contains no decodable image.');
    input = join(work, decoded);
  }

  const image = sharp(input, { limitInputPixels: maxPixels, failOn: 'warning' }).autoOrient();
  for (const [size, output] of [[1600, preview], [480, thumbnail]] as const) {
    signal.throwIfAborted();
    try {
      // Sharp strips input metadata when encoding a new image by default.
      await image.clone()
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .timeout({ seconds: 30 })
        .toFile(output);
    } catch (error) {
      const failure = error as Error;
      if (/open.*file|write|no space|permission|timeout/i.test(failure.message)) {
        throw new Error('Image processing could not complete.', { cause: error });
      }
      throw new InvalidMedia('Image could not be decoded.', { cause: error });
    }
  }
}

async function videoDuration(source: string, signal: AbortSignal, forcedMov = true) {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', ...(forcedMov ? movInput : ['-protocol_whitelist', 'file']),
    '-show_entries', 'format=duration:stream=codec_type,width,height,duration:stream_disposition=attached_pic',
    '-of', 'json', source,
  ], signal, 15_000);
  const probe: {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number; duration?: string; disposition?: { attached_pic?: number } }[];
  } = JSON.parse(stdout);
  const video = probe.streams?.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  if (!video?.width || !video.height || video.width * video.height > maxPixels) {
    throw new InvalidMedia('Video stream is missing or too large to decode.');
  }
  const durations = [probe.format?.duration, video.duration].map(Number).filter(Number.isFinite);
  const duration = Math.max(...durations);
  if (duration <= 0) throw new InvalidMedia('Video duration could not be determined.');
  return duration;
}

async function makeVideo(source: string, preview: string, thumbnail: string, limit: number, signal: AbortSignal) {
  if (await videoDuration(source, signal) > limit) throw new InvalidMedia('Video exceeds the duration limit.');

  await run('ffmpeg', [
    '-nostdin', '-v', 'error', '-xerror', ...movInput, '-threads', '2', '-i', source,
    '-map', '0:V:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1',
    '-filter_threads', '2',
    '-vf', "scale=w='min(iw,if(gte(iw,ih),1280,720))':h='min(ih,if(gte(iw,ih),720,1280))':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
    '-t', String(limit + 1), '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', preview,
  ], signal, 120_000);
  if (await videoDuration(preview, signal, false) > limit + 0.1) throw new InvalidMedia('Video exceeds the duration limit.');

  await run('ffmpeg', [
    '-nostdin', '-v', 'error', '-threads', '2', '-protocol_whitelist', 'file', '-i', preview,
    '-map', '0:V:0', '-map_metadata', '-1', '-frames:v', '1',
    '-vf', "scale='min(iw,480)':'min(ih,480)':force_original_aspect_ratio=decrease",
    '-c:v', 'libwebp', '-threads', '1', thumbnail,
  ], signal, 20_000);
}

export async function makePreview(options: {
  id: string;
  kind: 'photo' | 'video';
  storage: LocalStorage;
  directory: string;
  maxVideoSeconds: number;
  signal: AbortSignal;
}) {
  const { id, kind, storage, directory, maxVideoSeconds, signal } = options;
  const source = storage.originalPath(id);
  const format = await storage.readFormat(id);
  const work = join(directory, `.work-${id}`);
  const previewName = `${id}.${kind === 'photo' ? 'webp' : 'mp4'}`;
  const thumbnailName = `${id}-thumb.webp`;
  const preview = join(work, previewName);
  const thumbnail = join(work, thumbnailName);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { mode: 0o700 });
  try {
    if (kind === 'photo' && format?.startsWith('image/')) {
      await makePhoto(source, preview, thumbnail, format, work, signal);
    } else if (kind === 'video' && (format === 'video/mp4' || format === 'video/quicktime')) {
      await makeVideo(source, preview, thumbnail, maxVideoSeconds, signal);
    } else {
      throw new InvalidMedia('Unsupported media content.');
    }
    signal.throwIfAborted();
    await rename(preview, join(directory, previewName));
    await rename(thumbnail, join(directory, thumbnailName));
    return { previewPath: previewName, thumbnailPath: thumbnailName };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
