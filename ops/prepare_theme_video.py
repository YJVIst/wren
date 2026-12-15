"""Prepare optional silent playback copies offline. Never called by the web server."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

# Max long edge, frame rate, quality and peak bitrate in kbit/s.
PROFILES = {'mobile': (1280, 30, 25, 1050), 'desktop': (1920, 60, 23, 3200)}


def inspect_media(path):
    args = ['ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov',
            '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', str(path)]
    value = json.loads(subprocess.check_output(args, timeout=30))
    stream = next(s for s in value['streams'] if s['codec_type'] == 'video')
    return stream['width'], stream['height'], float(value['format']['duration'])


def prepare(source, output):
    if os.geteuid() == 0:
        raise ValueError('请使用普通用户在离线目录处理自己信任的视频')
    source = source.resolve(strict=True)
    if not source.is_file() or not 0 < source.stat().st_size <= 64 * 1024 * 1024:
        raise ValueError('需要 64 MiB 以内的本地 MP4')
    width, height, duration = inspect_media(source)
    if not 0 < duration <= 300 or not 0 < width * height <= 4096 * 4096:
        raise ValueError('视频过长或尺寸不支持，请保留原片')
    output.mkdir(mode=0o700, exist_ok=True)
    for profile, (edge, fps, crf, peak) in PROFILES.items():
        destination = output / (profile + '.mp4')
        if destination.exists():
            raise FileExistsError(destination)
        with tempfile.TemporaryDirectory(dir=output) as temp:
            movie = Path(temp).resolve() / 'render.mp4'
            size = min(edge, max(width, height))
            scale = (f'scale={size}:{size}:force_original_aspect_ratio=decrease:'
                     'force_divisible_by=2,setsar=1,format=yuv420p')
            args = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-nostdin',
                    '-protocol_whitelist', 'file', '-threads', '2', '-filter_threads', '2',
                    '-f', 'mov', '-i', str(source), '-map', '0:v:0', '-an', '-sn', '-dn',
                    '-map_metadata', '-1', '-map_chapters', '-1', '-vf', scale,
                    '-t', str(duration), '-fpsmax', str(fps), '-c:v', 'libx264', '-preset', 'fast', '-threads', '3',
                    '-crf', str(crf), '-maxrate', f'{peak}k', '-bufsize', f'{peak * 2}k',
                    '-movflags', '+faststart', '-fs', str(64 * 1024 * 1024), str(movie)]
            subprocess.run(args, timeout=1800, check=True)
            length = movie.stat().st_size
            w, h, seconds = inspect_media(movie)
            if abs(seconds - duration) > 1 / fps + .001 or not length or max(w, h) > edge:
                raise ValueError('视频验证未通过，保留原片')
            if length < source.stat().st_size:
                os.link(movie, destination)
                print(profile, w, h, seconds, length, flush=True)
            else:
                print(profile, '原片更小，无需生成副本', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='在独立目录准备 Wren 视频播放副本，保留原始文件。')
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    options = parser.parse_args()
    prepare(options.source, options.output)
