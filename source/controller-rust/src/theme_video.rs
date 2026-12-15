//! The theme JSON carries a poster and a random local id, never the movie bytes.
use crate::core::*;
use axum::{
    body::Body,
    http::{StatusCode, header},
    response::Response,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

const LIMIT: usize = 64 * 1024 * 1024;
const CHUNK: usize = 2 * 1024 * 1024;
pub const PREFIX: &str = "/api/public/theme/video/";
pub const UPLOAD: &str = "/api/admin/theme/video";

pub fn valid_id(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn path(dir: &Path, id: &str) -> PathBuf {
    debug_assert!(valid_id(id));
    dir.join(format!("theme-video-{id}.mp4"))
}
// Offline renditions are optional. The original ID and endpoint remain stable.
const PROFILES: [&str; 2] = ["mobile", "desktop"];

fn playback_path(dir: &Path, request: &str, current: &str) -> Option<PathBuf> {
    let (id, profile) = request.split_once('/').unwrap_or((request, ""));
    if !valid_id(id) || id != current {
        return None;
    }
    if request == id {
        return Some(path(dir, id));
    }
    PROFILES
        .contains(&profile)
        .then(|| dir.join(format!("theme-video-{id}.{profile}.mp4")))
}

pub fn profiles(dir: &Path, id: &str) -> Vec<&'static str> {
    if !valid_id(id) {
        return Vec::new();
    }
    PROFILES
        .into_iter()
        .filter(|profile| {
            playback_path(dir, &format!("{id}/{profile}"), id)
                .and_then(|file| file.symlink_metadata().ok())
                .is_some_and(|m| m.is_file() && m.len() > 0 && m.len() <= LIMIT as u64)
        })
        .collect()
}

pub fn remove(dir: &Path, id: &str) {
    if valid_id(id) {
        let _ = fs::remove_file(path(dir, id));
        for profile in PROFILES {
            let _ = fs::remove_file(dir.join(format!("theme-video-{id}.{profile}.mp4")));
        }
    }
}
pub fn recover(dir: &Path, current: &mut String) -> bool {
    // Clean interrupted uploads after a restart, never delete unrelated files.
    if let Ok(files) = fs::read_dir(dir) {
        for entry in files.flatten() {
            let name = entry.file_name();
            if let Some(id) = name
                .to_str()
                .and_then(|n| n.strip_prefix("theme-video-"))
                .and_then(|n| n.strip_suffix(".mp4"))
            {
                let (id, known) = match id.split_once('.') {
                    None => (id, true),
                    Some((base, profile)) => (base, PROFILES.contains(&profile)),
                };
                if known && valid_id(id) && (id != current || !path(dir, id).is_file()) {
                    remove(dir, id);
                }
            }
        }
    }
    if valid_id(current) && !path(dir, current).is_file() {
        current.clear();
        return true;
    }
    false
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Chunk {
    revision: String,
    id: String,
    offset: usize,
    total: usize,
    data: String,
}
pub struct Upload {
    pub id: String,
    owner: String,
    revision: String,
    total: usize,
    written: usize,
    file: File,
    temp: Option<PathBuf>,
}
impl Drop for Upload {
    fn drop(&mut self) {
        if let Some(p) = self.temp.take() {
            let _ = fs::remove_file(p);
        }
    }
}
impl Upload {
    pub fn ready(&self, id: &str, owner: &str, revision: &str) -> bool {
        self.id == id
            && self.owner == owner
            && self.revision == revision
            && self.written == self.total
    }
    pub fn publish(&mut self) {
        self.temp = None;
    }
}
fn invalid() -> ApiError {
    ApiError::new(400, "请选择浏览器可以播放的 MP4 视频")
}
fn conflict() -> ApiError {
    ApiError::new(409, "视频上传状态已变化，请重新保存主题")
}

// Walk a bounded number of ISO BMFF boxes, seeking past payloads. A renamed
// file or audio-only container cannot be published as a video background.
fn check_movie(file: &mut File, len: u64) -> ApiResult<()> {
    fn scan(
        file: &mut File,
        mut pos: u64,
        end: u64,
        depth: usize,
        budget: &mut usize,
    ) -> ApiResult<bool> {
        let mut video = false;
        let mut media = false;
        while pos < end {
            if end - pos < 8 || *budget == 0 {
                return Err(invalid());
            }
            *budget -= 1;
            let mut h = [0; 8];
            file.seek(SeekFrom::Start(pos))
                .and_then(|_| file.read_exact(&mut h))
                .map_err(|_| invalid())?;
            let mut start = pos + 8;
            let size = match u32::from_be_bytes(h[..4].try_into().unwrap()) {
                0 => end - pos,
                1 => {
                    let mut big = [0; 8];
                    file.read_exact(&mut big).map_err(|_| invalid())?;
                    start += 8;
                    u64::from_be_bytes(big)
                }
                n => n as u64,
            };
            if size < start - pos || size > end - pos {
                return Err(invalid());
            }
            pos += size;
            let kind = &h[4..];
            if depth == 0 && pos == size && (kind != b"ftyp" || pos - start < 8) {
                return Err(invalid());
            }
            match (depth, kind) {
                (0, b"mdat") => media |= pos > start,
                (0, b"moov") | (1, b"trak") | (2, b"mdia") => {
                    video |= scan(file, start, pos, depth + 1, budget)?;
                }
                (3, b"hdlr") if pos - start >= 12 => {
                    let mut data = [0; 12];
                    file.read_exact(&mut data).map_err(|_| invalid())?;
                    video |= &data[8..] == b"vide";
                }
                _ => {}
            }
        }
        Ok(video && (depth != 0 || media))
    }
    if !scan(file, 0, len, 0, &mut 4096)? {
        return Err(invalid());
    }
    Ok(())
}

pub async fn upload(app: App, c: Context, bytes: Vec<u8>) -> ApiResult<ApiReply> {
    if c.method != "POST" {
        return Err(ApiError::new(405, "请求方法不正确"));
    }
    let handle = tokio::runtime::Handle::current();
    tokio::task::spawn_blocking(move || {
        let input: Chunk = decode(&bytes)?;
        if !(1..=LIMIT).contains(&input.total) || input.offset >= input.total {
            return Err(ApiError::new(413, "视频最大 64 MiB"));
        }
        let raw = STANDARD.decode(&input.data).map_err(|_| invalid())?;
        if raw.len() != (input.total - input.offset).min(CHUNK) {
            return Err(invalid());
        }
        let owner = {
            let mut i = app.lock();
            let user = app.guard(&mut i, &c, true, true)?;
            if input.revision != i.data.theme.revision {
                return Err(conflict());
            }
            user.handle
        };
        let mut slot = app.0.video.try_lock().map_err(|_| conflict())?;
        if input.offset == 0 && input.id.is_empty() {
            let id = token()[..32].to_string();
            let temp = path(&app.0.dir, &id);
            let file = OpenOptions::new()
                .read(true)
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&temp)
                .map_err(|_| ApiError::internal())?;
            *slot = Some(Upload {
                id: id.clone(),
                owner: owner.clone(),
                revision: input.revision.clone(),
                total: input.total,
                written: 0,
                file,
                temp: Some(temp),
            });
            let weak = std::sync::Arc::downgrade(&app.0);
            handle.spawn(async move {
                tokio::time::sleep(Duration::from_secs(900)).await;
                if let Some(shared) = weak.upgrade()
                    && let Ok(mut slot) = shared.video.lock()
                    && slot.as_ref().is_some_and(|v| v.id == id)
                {
                    *slot = None;
                }
            });
        }
        let v = slot.as_mut().ok_or_else(conflict)?;
        if (input.offset != 0 && input.id != v.id)
            || input.offset != v.written
            || owner != v.owner
            || input.total != v.total
            || input.revision != v.revision
        {
            return Err(conflict());
        }
        let next = v.written + raw.len();
        let result = v
            .file
            .write_all(&raw)
            .and_then(|()| {
                if next == v.total {
                    v.file.sync_all()
                } else {
                    Ok(())
                }
            })
            .map_err(|_| ApiError::internal())
            .and_then(|()| {
                if next == v.total {
                    check_movie(&mut v.file, next as u64)
                } else {
                    Ok(())
                }
            });
        if let Err(e) = result {
            *slot = None;
            return Err(e);
        }
        v.written = next;
        Ok(ApiReply::ok(serde_json::json!({"id":v.id,"offset":next})))
    })
    .await
    .map_err(|_| ApiError::internal())?
}

fn range(input: &str, len: u64) -> Option<(u64, u64)> {
    if len == 0 {
        return None;
    }
    if input.is_empty() {
        return Some((0, len - 1));
    }
    let (left, right) = input.strip_prefix("bytes=")?.split_once('-')?;
    let number = |s: &str| {
        s.bytes()
            .all(|c| c.is_ascii_digit())
            .then(|| s.parse::<u64>().ok())
            .flatten()
    };
    if left.is_empty() {
        let n = number(right)?;
        return (n > 0).then(|| (len.saturating_sub(n), len - 1));
    }
    let start = number(left)?;
    let end = if right.is_empty() {
        len - 1
    } else {
        number(right)?.min(len - 1)
    };
    (start <= end).then_some((start, end))
}
pub async fn serve(app: &App, c: &Context, id: &str) -> ApiResult<Response> {
    let missing = || ApiError::new(404, "背景视频不存在");
    if !matches!(c.method.as_str(), "GET" | "HEAD") {
        return Err(ApiError::new(405, "请求方法不正确"));
    }
    if (app.0.php_gateway && !app.gateway(c)) || c.header("Sec-Fetch-Site") == "cross-site" {
        return Err(ApiError::new(403, "请求来源不正确"));
    }
    let file_path = {
        let mut i = app.lock();
        i.request(&format!("theme-video:{}", c.ip), 240)?;
        if i.data.theme.preset != "liquid" {
            return Err(missing());
        }
        playback_path(&app.0.dir, id, &i.data.theme.video).ok_or_else(missing)?
    };
    let info = tokio::fs::symlink_metadata(&file_path)
        .await
        .map_err(|_| missing())?;
    if !info.is_file() || info.len() == 0 || info.len() > LIMIT as u64 {
        return Err(missing());
    }
    let mut file = tokio::fs::File::open(file_path)
        .await
        .map_err(|_| missing())?;
    let len = file.metadata().await.map_err(|_| missing())?.len();
    let input = c.header("Range");
    let mut builder = Response::builder()
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, "video/mp4")
        .header("cross-origin-resource-policy", "same-origin");
    let Some((a, b)) = range(input, len) else {
        return builder
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{len}"))
            .body(Body::empty())
            .map_err(|_| ApiError::internal());
    };
    if !input.is_empty() {
        builder = builder
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {a}-{b}/{len}"));
    }
    let size = b - a + 1;
    let body = if c.method == "HEAD" {
        Body::empty()
    } else {
        file.seek(SeekFrom::Start(a)).await.map_err(|_| missing())?;
        Body::from_stream(ReaderStream::with_capacity(file.take(size), 64 * 1024))
    };
    builder
        .header(header::CONTENT_LENGTH, size)
        .header(header::CACHE_CONTROL, "private, max-age=86400, immutable")
        .body(body)
        .map_err(|_| ApiError::internal())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_active_video_can_select_a_known_rendition() {
        let dir = Path::new("/tmp");
        let id = "a".repeat(32);
        assert_eq!(playback_path(dir, &id, &id), Some(path(dir, &id)));
        for profile in PROFILES {
            assert_eq!(
                playback_path(dir, &format!("{id}/{profile}"), &id),
                Some(dir.join(format!("theme-video-{id}.{profile}.mp4")))
            );
        }
        for suffix in ["/", "/mobile/", "/../desktop", "/%2e", "/x", ".desktop"] {
            assert!(playback_path(dir, &format!("{id}{suffix}"), &id).is_none());
        }
        assert!(playback_path(dir, &format!("{id}/mobile"), &"b".repeat(32)).is_none());
        assert!(playback_path(dir, "../mobile", "..").is_none());
    }

    #[test]
    fn bounded_single_ranges() {
        for (s, out) in [
            ("", (0, 99)),
            ("bytes=0-1", (0, 1)),
            ("bytes=40-", (40, 99)),
            ("bytes=-8", (92, 99)),
            ("bytes=-300", (0, 99)),
            ("bytes=98-100", (98, 99)),
        ] {
            assert_eq!(range(s, 100), Some(out));
        }
        for s in [
            "bytes=100-",
            "bytes=12-9",
            "bytes=0-1,3-4",
            "bytes=-0",
            "bytes=+5-",
            "bytes=-",
            "bytes=18446744073709551616-",
            "x=0-1",
        ] {
            assert!(range(s, 100).is_none());
        }
        assert!(range("", 0).is_none());
    }

    #[test]
    fn video_is_local_and_poster_required() {
        let mut t = crate::theme::Theme {
            preset: "liquid".into(),
            video: "b".repeat(32),
            ..Default::default()
        };
        assert!(t.fields().is_err());
        t.background = Some(Default::default());
        assert!(t.fields().is_ok());
        t.glass_blur = Some(25);
        assert!(t.fields().is_err());
        t.glass_blur = Some(0);
        t.background_x = Some(101);
        assert!(t.fields().is_err());
        t.background_x = Some(0);
        t.preset = "clear".into();
        assert!(t.fields().is_err());
        assert!(!valid_id("../video.mp4"));
        assert!(!valid_id("https://example.com/"));
    }

    #[test]
    fn container_requires_video_track_and_nonempty_media() {
        fn atom(kind: &[u8], data: &[u8]) -> Vec<u8> {
            [&((8 + data.len()) as u32).to_be_bytes()[..], kind, data].concat()
        }
        let path = std::env::temp_dir().join(format!("wren-mp4-test-{}", token()));
        let mut file = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
            .unwrap();
        fs::remove_file(path).unwrap();
        for (track, media, ok) in [
            (b"vide", true, true),
            (b"soun", true, false),
            (b"vide", false, false),
        ] {
            let handler = atom(b"hdlr", &[&[0; 8][..], track].concat());
            let moov = atom(b"moov", &atom(b"trak", &atom(b"mdia", &handler)));
            let payload = [
                atom(b"ftyp", b"isom0000"),
                atom(b"mdat", if media { b"x" } else { b"" }),
                moov,
            ]
            .concat();
            file.rewind().unwrap();
            file.write_all(&payload).unwrap();
            assert_eq!(check_movie(&mut file, payload.len() as u64).is_ok(), ok);
            assert!(check_movie(&mut file, payload.len() as u64 - 1).is_err());
        }
    }
}
