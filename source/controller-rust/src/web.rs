//! Embedded pages for the Nginx + Rust distribution. No filesystem URL mapping.
use crate::core::*;
use axum::{
    body::{Body, Bytes},
    http::{Request, header},
    response::{IntoResponse, Response},
};
include!(concat!(env!("OUT_DIR"), "/web_assets.rs"));
pub const CSP: &str = "default-src 'none'; script-src 'self'; worker-src 'self'; frame-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
pub fn secure(mut response: Response) -> Response {
    let h = response.headers_mut();
    for (name, value) in [
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "DENY"),
        ("referrer-policy", "no-referrer"),
        (
            "permissions-policy",
            "camera=(), microphone=(), geolocation=()",
        ),
        ("content-security-policy", CSP),
    ] {
        h.insert(
            header::HeaderName::from_static(name),
            header::HeaderValue::from_static(value),
        );
    }
    h.entry(header::CACHE_CONTROL)
        .or_insert(header::HeaderValue::from_static("no-store"));
    response
}
pub fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
pub fn host_matches(req: &Request<Body>, origin: &str) -> bool {
    req.headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.eq_ignore_ascii_case(
                origin
                    .trim_start_matches("https://")
                    .trim_start_matches("http://"),
            )
        })
}
#[derive(Default, Eq, PartialEq)]
pub struct Page {
    pub name: String,
    pub liquid: bool,
    pub session: bool,
    pub gzip: bool,
}

// Negotiate only explicitly supported gzip. Allow identity for ambiguous offers.
pub fn accepts_gzip(headers: &axum::http::HeaderMap) -> bool {
    headers
        .get_all(header::ACCEPT_ENCODING)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .any(|item| {
            let mut parts = item.split(';');
            parts
                .next()
                .is_some_and(|v| v.trim().eq_ignore_ascii_case("gzip"))
                && parts.all(|p| {
                    p.split_once('=').is_some_and(|(key, q)| {
                        key.trim().eq_ignore_ascii_case("q")
                            && q.trim().parse::<f32>().is_ok_and(|v| v > 0.0 && v <= 1.0)
                    })
                })
        })
}

fn compress(html: &[u8]) -> std::io::Result<Vec<u8>> {
    use std::io::Write;
    let mut stream = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
    stream.write_all(html)?;
    stream.finish()
}

struct EncodedPage {
    key: Page,
    bytes: Bytes,
}

impl Page {
    fn render(&self) -> String {
        // This hint only chooses the first request. Each API still checks the session itself.
        let preload = if self.session {
            r#"<link id="initial-board-session" rel="preload" as="fetch" crossorigin href="/api/session">"#
        } else {
            ""
        };
        let mut html = VIEW.replace("__BOARD_BOOTSTRAP__", preload);
        if self.liquid {
            html = html.replacen(
                r#"data-appearance="default""#,
                r#"data-appearance="liquid""#,
                1,
            );
        }
        html.replace("__SITE_NAME__", &escape(&self.name))
    }

    fn encode(self) -> (Bytes, bool) {
        use std::sync::Mutex;
        if !self.gzip {
            return (Bytes::from(self.render()), false);
        }
        // Only the escaped site name, built-in palette and a preload hint vary.
        // Never retain cookies, identifiers, API responses or per-user content.
        static TEMPLATES: [Mutex<Option<EncodedPage>>; 2] = [const { Mutex::new(None) }; 2];
        let slot = &TEMPLATES[usize::from(self.session)];
        let load = || slot.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = load().as_ref().filter(|entry| entry.key == self) {
            return (entry.bytes.clone(), true);
        }
        let html = self.render();
        let Ok(compressed) = compress(html.as_bytes()) else {
            return (Bytes::from(html), false);
        };
        let bytes = Bytes::from(compressed);
        *load() = Some(EncodedPage {
            key: self,
            bytes: bytes.clone(),
        });
        (bytes, true)
    }
}

pub fn response(path: &str, head: bool, page: Page) -> Response {
    if path == "/" {
        let (bytes, encoded) = page.encode();
        let length = bytes.len();
        // Prevent intermediary script injection without relaxing the CSP. Since
        // no-transform may also disable edge compression, encode at the origin.
        let mut response = (
            [
                (header::CONTENT_TYPE, "text/html; charset=utf-8"),
                (header::CACHE_CONTROL, "private, no-store, no-transform"),
                (header::VARY, "Accept-Encoding"),
            ],
            if head { Bytes::new() } else { bytes },
        )
            .into_response();
        if encoded {
            response.headers_mut().insert(
                header::CONTENT_ENCODING,
                header::HeaderValue::from_static("gzip"),
            );
        }
        response.headers_mut().insert(
            header::CONTENT_LENGTH,
            header::HeaderValue::from_str(&length.to_string()).expect("numeric content length"),
        );
        return response;
    }
    if let Some((_, mime, body)) = ASSETS.iter().find(|(url, _, _)| *url == path) {
        let mut r = Response::new(if head {
            Body::empty()
        } else {
            Body::from(*body)
        });
        r.headers_mut()
            .insert(header::CONTENT_TYPE, header::HeaderValue::from_static(mime));
        r.headers_mut().insert(
            header::CONTENT_LENGTH,
            header::HeaderValue::from_str(&body.len().to_string()).expect("numeric content length"),
        );
        r.headers_mut().insert(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
        if path.starts_with("/assets/download-service-") {
            r.headers_mut().insert(
                header::HeaderName::from_static("service-worker-allowed"),
                header::HeaderValue::from_static("/"),
            );
        }
        return r;
    }
    ApiError::new(404, "页面不存在").into_response()
}
/// HTTP setup uses a separate cookie; secure-origin sessions cannot be downgraded.
pub fn reply(mut reply: crate::core::ApiReply, origin: &str) -> Response {
    if origin.starts_with("http://")
        && let Some(cookie) = reply.cookie.as_mut()
    {
        *cookie = cookie
            .replace("__Host-vistart_probe=", "vistart_probe_http=")
            .replace("; Secure;", ";");
    }
    reply.into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn site_names_are_escaped_in_text_and_attributes() {
        assert_eq!(escape("<script>\"'&"), "&lt;script&gt;&quot;&#39;&amp;");
    }
    #[tokio::test]
    async fn head_keeps_the_representation_length_without_sending_the_body() {
        for path in ["/", ASSETS[0].0] {
            let get = response(path, false, Page::default());
            let expected = get.headers()[header::CONTENT_LENGTH].clone();
            let bytes = axum::body::to_bytes(get.into_body(), usize::MAX)
                .await
                .unwrap();
            assert_eq!(
                expected.to_str().unwrap().parse::<usize>().unwrap(),
                bytes.len()
            );
            let head = response(path, true, Page::default());
            assert_eq!(head.headers()[header::CONTENT_LENGTH], expected);
            assert!(
                axum::body::to_bytes(head.into_body(), usize::MAX)
                    .await
                    .unwrap()
                    .is_empty()
            );
        }
    }
    #[test]
    fn only_compress_for_accepted_gzip() {
        for (offer, expected) in [
            ("br, GZip", true),
            ("gzip; q=0.25, br", true),
            ("gzip;q=0, *", false),
            ("gzip;q=0.000", false),
            ("br", false),
            ("gzip;q=wrong", false),
        ] {
            let mut headers = axum::http::HeaderMap::new();
            headers.insert(header::ACCEPT_ENCODING, offer.parse().unwrap());
            assert_eq!(accepts_gzip(&headers), expected, "{offer}");
        }
    }
    #[tokio::test]
    async fn liquid_first_paint_retains_csp_and_private_session_hint() {
        use std::io::Read;
        let page = || Page {
            name: "<demo>".into(),
            liquid: true,
            session: true,
            gzip: true,
        };
        let get = secure(response("/", false, page()));
        let head = secure(response("/", true, page()));
        assert_eq!(head.headers(), get.headers());
        assert_eq!(
            get.headers()[header::CACHE_CONTROL],
            "private, no-store, no-transform"
        );
        assert_eq!(get.headers()[header::CONTENT_SECURITY_POLICY], CSP);
        assert_eq!(get.headers()[header::VARY], "Accept-Encoding");
        assert_eq!(get.headers()[header::CONTENT_ENCODING], "gzip");
        let bytes = axum::body::to_bytes(get.into_body(), usize::MAX)
            .await
            .unwrap();
        let mut html = String::new();
        flate2::read::GzDecoder::new(&bytes[..])
            .read_to_string(&mut html)
            .unwrap();
        assert!(
            html.contains(r#"data-appearance="liquid""#) && html.contains("initial-board-session")
        );
        assert!(html.contains("&lt;demo&gt;") && !html.contains("<demo>"));
        let guest = response("/", false, Page::default());
        assert!(!guest.headers().contains_key(header::CONTENT_ENCODING));
        let bytes = axum::body::to_bytes(guest.into_body(), usize::MAX)
            .await
            .unwrap();
        let html = std::str::from_utf8(&bytes).unwrap();
        assert!(
            html.contains(r#"data-appearance="default""#)
                && !html.contains("initial-board-session")
        );
    }

    #[test]
    fn gzip_tracks_name_theme_and_preload_without_mixing_visitors() {
        use std::io::Read;
        for (name, liquid, session) in [
            ("one", true, true),
            ("one", true, false),
            ("one", false, false),
            ("two", false, false),
            ("one", true, true),
        ] {
            let page = Page {
                name: name.into(),
                liquid,
                session,
                gzip: true,
            };
            let expected = page.render();
            let (bytes, gzip) = page.encode();
            assert!(gzip);
            let mut actual = String::new();
            flate2::read::GzDecoder::new(&bytes[..])
                .read_to_string(&mut actual)
                .unwrap();
            assert_eq!(actual, expected);
            assert_eq!(actual.contains("initial-board-session"), session);
        }
    }

    #[test]
    fn embedded_assets_are_public_and_bound_to_known_paths() {
        assert!(ASSETS.len() > 200);
        assert!(
            ASSETS
                .iter()
                .all(|(path, _, _)| path.starts_with("/assets/") || *path == "/favicon.svg")
        );
        for path in [
            "/storage/control/auth.json",
            "/app/view.html",
            "/bin/probe-linux-amd64",
            "/assets/../app.key",
            "/source/Cargo.toml",
            "/install",
        ] {
            assert_eq!(response(path, false, Page::default()).status(), 404);
        }
    }

    #[test]
    fn http_and_https_sessions_have_separate_cookies() {
        let secure = reply(
            ApiReply::session(serde_json::json!({}), "id"),
            "https://probe.example",
        );
        let cookie = secure
            .headers()
            .get(header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap();
        assert!(cookie.starts_with("__Host-vistart_probe="));
        assert!(cookie.contains("; Secure;"));
        let initial = reply(
            ApiReply::session(serde_json::json!({}), "id"),
            "http://192.0.2.5:19281",
        );
        let cookie = initial
            .headers()
            .get(header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap();
        assert!(cookie.starts_with("vistart_probe_http="));
        assert!(!cookie.contains("; Secure;"));
        assert!(cookie.contains("HttpOnly"));
    }
    #[test]
    fn initial_http_host_includes_its_port() {
        let r = Request::builder()
            .header(header::HOST, "192.0.2.5:19281")
            .body(Body::empty())
            .unwrap();
        assert!(host_matches(&r, "http://192.0.2.5:19281"));
        assert!(!host_matches(&r, "http://192.0.2.5:19282"));
        assert!(!host_matches(&r, "https://probe.example"));
    }
}
