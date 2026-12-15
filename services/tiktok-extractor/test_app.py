import unittest
import io
import wave
from unittest.mock import Mock, patch

from app import create_app, select_video
import imageio_ffmpeg

URL = "https://www.tiktok.com/@livbedumb/video/7664638157358517534"
KEY = "test-only-key-not-a-real-secret-123456789"
HEADERS = {"Authorization": "Bearer " + KEY}


def info():
    return {"uploader": "Creator", "formats": [
        {"url": "https://v.tiktokcdn.com/720.mp4", "vcodec": "h264", "acodec": "aac", "ext": "mp4", "height": 720},
        {"url": "https://v.tiktokcdn.com/1080.mp4", "vcodec": "h264", "acodec": "aac", "ext": "mp4", "height": 1080},
        {"url": "https://v.tiktokcdn.com/audio.mp3", "vcodec": "none", "acodec": "mp3", "ext": "mp3"},
    ]}


class ExtractorTests(unittest.TestCase):
    def test_h264_beats_higher_resolution_hevc(self):
        formats = info()["formats"] + [{"url": "https://v.tiktokcdn.com/hevc.mp4", "vcodec": "h265", "acodec": "aac", "ext": "mp4", "height": 2160, "tbr": 9000}]
        self.assertEqual(select_video(formats)["url"], "https://v.tiktokcdn.com/1080.mp4")

    def test_avc1_and_h264_format_ids_are_preferred(self):
        for codec, format_id in [("avc1.640028", "avc"), ("unknown", "h264_720p_1000-0")]:
            h264 = {"url": "https://v.tiktokcdn.com/avc.mp4", "vcodec": codec, "format_id": format_id, "acodec": "aac", "ext": "mp4", "height": 720}
            hevc = {**h264, "url": "https://v.tiktokcdn.com/hevc.mp4", "vcodec": "h265", "format_id": "bytevc1_1080p", "height": 1080}
            self.assertEqual(select_video([hevc, h264]), h264)

    def test_best_hevc_is_fallback_only(self):
        low = {"url": "https://v.tiktokcdn.com/720.mp4", "vcodec": "hvc1", "acodec": "aac", "ext": "mp4", "height": 720}
        high = {**low, "url": "https://v.tiktokcdn.com/1080.mp4", "vcodec": "h265", "height": 1080}
        self.assertEqual(select_video([low, high]), high)

    def test_explicit_h264_wins_over_generic_play_codec_hint(self):
        generic = {"url": "https://v.tiktokcdn.com/play.mp4", "vcodec": "h264", "format_id": "play", "acodec": "aac", "ext": "mp4", "height": 2160}
        explicit = {**generic, "url": "https://v.tiktokcdn.com/h264.mp4", "format_id": "h264_720p_1000-0", "height": 720}
        self.assertEqual(select_video([generic, explicit]), explicit)

    def test_bytevc1_format_id_and_non_playable_formats(self):
        hevc = {"url": "https://v.tiktokcdn.com/hevc.mp4", "vcodec": "unknown", "format_id": "bytevc1_720p", "acodec": "aac", "ext": "mp4"}
        self.assertEqual(select_video([hevc]), hevc)
        for change in [{"acodec": "none"}, {"has_drm": True}, {"protocol": "m3u8_native"}, {"url": "https://evil.example/video.mp4"}, {"vcodec": "bytevc2", "format_id": "bytevc2_1080p"}]:
            self.assertIsNone(select_video([{**hevc, **change}]))

    def setUp(self):
        self.time = 0
        self.extractor = Mock(side_effect=lambda url: info())
        self.app = create_app(self.extractor, lambda: self.time)
        self.app.config.update(TESTING=True, API_KEY=KEY, PUBLIC_BASE_URL="https://test.onrender.com", FFMPEG_PATH="")
        self.client = self.app.test_client()

    def load(self, url=URL):
        return self.client.post("/extract", json={"url": url}, headers=HEADERS)

    def test_authentication_and_health(self):
        self.assertEqual(self.client.get("/health").status_code, 200)
        self.assertEqual(self.client.post("/extract", json={"url": URL}).status_code, 401)
        self.app.config["API_KEY"] = ""
        self.assertEqual(self.client.get("/health").status_code, 503)
        self.assertEqual(self.load().status_code, 503)
        self.extractor.assert_not_called()

    def test_rejects_profiles_playlists_private_networks_and_host_spoofing(self):
        for url in ["https://127.0.0.1/", "https://tiktok.com.evil.test/@x/video/7664638157358517534", "https://www.tiktok.com/@x", "https://www.tiktok.com/@x/photo/7664638157358517534", "http://www.tiktok.com/@x/video/7664638157358517534", "https://user:pass@www.tiktok.com/@x/video/7664638157358517534"]:
            self.assertEqual(self.load(url).status_code, 400)
        self.extractor.assert_not_called()

    def test_normalization_cache_and_real_audio(self):
        result = self.load().get_json()
        self.assertTrue(result["hdUrl"].startswith("https://test.onrender.com/media/"))
        self.assertTrue(result["audioUrl"])
        self.assertEqual(result["wmUrl"], "")
        self.assertEqual(self.load(URL + "?lang=en").get_json(), result)
        self.assertEqual(self.extractor.call_count, 1)
        self.time = 241
        self.assertNotEqual(self.load().get_json()["hdUrl"], result["hdUrl"])

    def test_missing_audio_is_not_faked(self):
        self.extractor.side_effect = lambda url: {"formats": info()["formats"][:2]}
        self.assertEqual(self.load().get_json()["audioUrl"], "")

    @patch("app.requests.Session")
    def test_real_mp3_encoding_when_source_has_no_mp3(self, session_class):
        self.app.config["FFMPEG_PATH"] = imageio_ffmpeg.get_ffmpeg_exe()
        self.extractor.side_effect = lambda url: {"formats": info()["formats"][:2]}
        path = self.load().get_json()["audioUrl"].replace("https://test.onrender.com", "")
        source = io.BytesIO()
        with wave.open(source, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(8000)
            wav.writeframes(b"\x00\x00" * 8000)
        upstream = Mock(status_code=200, headers={"Content-Type": "video/mp4"})
        upstream.iter_content.return_value = [source.getvalue()]
        session_class.return_value.get.return_value = upstream
        response = self.client.get(path)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content_type, "audio/mpeg")
        self.assertTrue(response.data.startswith(b"ID3"))
        self.assertGreater(len(response.data), 1000)
        response.close()

    @patch("app.requests.Session")
    def test_failed_conversion_is_not_returned_as_mp3(self, session_class):
        self.app.config["FFMPEG_PATH"] = imageio_ffmpeg.get_ffmpeg_exe()
        self.extractor.side_effect = lambda url: {"formats": info()["formats"][:2]}
        path = self.load().get_json()["audioUrl"].replace("https://test.onrender.com", "")
        upstream = Mock(status_code=200, headers={"Content-Type": "video/mp4"})
        upstream.iter_content.return_value = [b"invalid video"]
        session_class.return_value.get.return_value = upstream
        response = self.client.get(path)
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.get_json()["code"], "AUDIO_CONVERSION_FAILED")

    def test_no_video_and_failures_do_not_leak_details(self):
        self.extractor.side_effect = lambda url: {"formats": []}
        self.assertEqual(self.load().status_code, 422)
        self.extractor.side_effect = RuntimeError("private upstream cookie")
        response = self.load()
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("cookie", response.get_data(as_text=True))

    def test_invalid_and_expired_media(self):
        self.assertEqual(self.client.get("/media/unknown").status_code, 410)
        path = self.load().get_json()["hdUrl"].replace("https://test.onrender.com", "")
        self.time = 601
        self.assertEqual(self.client.get(path).status_code, 410)

    def test_extraction_failures_have_safe_diagnostics(self):
        for message, reason in [("HTTP Error 403: secret URL", "SOURCE_BLOCKED"), ("HTTP Error 429", "SOURCE_RATE_LIMIT"), ("Login required", "SOURCE_RESTRICTED"), ("Unable to extract webpage video data", "SOURCE_RESPONSE_UNREADABLE")]:
            self.extractor.side_effect = RuntimeError(message)
            response = self.load()
            self.assertEqual(response.status_code, 502)
            self.assertEqual(response.get_json()["reason"], reason)
            self.assertNotIn("secret URL", response.get_data(as_text=True))

    @patch("app.requests.Session")
    def test_media_uses_best_format_and_streams_bytes(self, session_class):
        path = self.load().get_json()["hdUrl"].replace("https://test.onrender.com", "")
        upstream = Mock(status_code=200, headers={"Content-Type": "video/mp4", "Content-Length": "4"})
        upstream.iter_content.return_value = [b"test"]
        session_class.return_value.get.return_value = upstream
        response = self.client.get(path)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, b"test")
        self.assertEqual(session_class.return_value.get.call_args.args[0], "https://v.tiktokcdn.com/1080.mp4")
        upstream.close.assert_called()

    @patch("app.requests.Session")
    def test_media_rejects_redirects_to_private_network(self, session_class):
        path = self.load().get_json()["hdUrl"].replace("https://test.onrender.com", "")
        session_class.return_value.get.return_value = Mock(status_code=302, headers={"Location": "https://127.0.0.1/private"})
        self.assertEqual(self.client.get(path).status_code, 502)
        self.assertEqual(session_class.return_value.get.call_count, 1)

    @patch("app.requests.Session")
    def test_public_session_cookies_stay_server_side_and_reach_media_request(self, session_class):
        cookie = object()
        self.extractor.side_effect = lambda url: {**info(), "_media_cookies": [cookie]}
        response = self.load()
        self.assertNotIn("_media_cookies", response.get_json())
        path = response.get_json()["hdUrl"].replace("https://test.onrender.com", "")
        upstream = Mock(status_code=200, headers={"Content-Type": "video/mp4"})
        upstream.iter_content.return_value = [b"test"]
        session_class.return_value.get.return_value = upstream
        self.assertEqual(self.client.get(path).data, b"test")
        session_class.return_value.cookies.set_cookie.assert_called_once_with(cookie)

    def test_rate_limit_and_request_size(self):
        for i in range(20):
            self.load(URL[:-2] + str(10 + i))
        self.assertEqual(self.load().status_code, 429)
        self.assertEqual(self.client.post("/extract", data="x" * 5000, content_type="application/json", headers=HEADERS).status_code, 413)


if __name__ == "__main__":
    unittest.main()
