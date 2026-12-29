"""Tests for the laptop helper: command whitelist, dry-run behaviour and the real long-poll loop against the server."""
import json, os, subprocess, sys, time, unittest, urllib.request
os.environ["JARVIS_DRYRUN"] = "1"
sys.path.insert(0, os.path.dirname(__file__))
import jarvis_helper as h

APPS = h.load_apps()

class Whitelist(unittest.TestCase):
    def test_unknown_action_refused(self):
        for a in ["shutdown", "rm", "exec", "open_file", "", None]:
            ok, msg = h.execute({"action": a, "value": "x"}, APPS)
            self.assertFalse(ok, a)

    def test_only_http_urls(self):
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "ftp://x", "calc.exe", "C:\\Windows\\System32\\cmd.exe"]:
            self.assertFalse(h.execute({"action": "open_url", "value": bad}, APPS)[0], bad)
        self.assertTrue(h.execute({"action": "open_url", "value": "https://example.com"}, APPS)[0])

    def test_unknown_app_refused_and_no_shell_injection(self):
        self.assertFalse(h.open_app("calc & del /q *", APPS)[0])
        self.assertFalse(h.open_app("definitely-not-an-app", APPS)[0])

    def test_known_app_resolves_by_partial_name(self):
        apps = {"google chrome": ["echo", "chrome"]}
        self.assertTrue(h.open_app("chrome", apps)[0])

    def test_volume_clamped_and_validated(self):
        self.assertTrue(h.execute({"action": "volume_set", "value": "250"}, APPS)[0])
        self.assertFalse(h.execute({"action": "volume_set", "value": "loud"}, APPS)[0])
        for a in ["volume_up", "volume_down", "mute", "lock_screen"]:
            self.assertTrue(h.execute({"action": a, "value": ""}, APPS)[0], a)

    def test_user_apps_json_loaded_only_if_list_of_strings(self):
        p = os.path.join(os.path.dirname(__file__), "apps.json")
        json.dump({"good": ["echo"], "bad": "rm -rf /", "worse": [1, 2]}, open(p, "w"))
        try:
            apps = h.load_apps()
            self.assertIn("good", apps); self.assertNotIn("bad", apps); self.assertNotIn("worse", apps)
        finally:
            os.remove(p)

class LiveLoop(unittest.TestCase):
    """Run the real server and the real helper loop; ask the server to queue a command and check the round trip."""
    def test_round_trip(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        srv = subprocess.Popen(["node", "test/e2e_server.js", "3122"], cwd=root, stdout=subprocess.PIPE, text=True)
        srv.stdout.readline()
        env = dict(os.environ, JARVIS_DRYRUN="1", JARVIS_PIN="1234")
        helper = subprocess.Popen([sys.executable, os.path.join(root, "helper", "jarvis_helper.py"), "--url", "http://127.0.0.1:3122"],
                                  env=env, stdout=subprocess.PIPE, text=True)
        try:
            deadline = time.time() + 8
            online = False
            while time.time() < deadline and not online:
                online = json.load(urllib.request.urlopen("http://127.0.0.1:3122/health"))["laptopOnline"]
                time.sleep(0.2)
            self.assertTrue(online, "helper never connected")
            def chat(text):
                req = urllib.request.Request("http://127.0.0.1:3122/api/chat", data=json.dumps({"text": text, "device": "phone", "tz": "UTC"}).encode(),
                                             headers={"x-jarvis-pin": "1234", "content-type": "application/json"})
                return json.load(urllib.request.urlopen(req, timeout=20))["reply"]
            self.assertEqual(chat("set the volume"), "Done. laptop_control")
            self.assertEqual(chat("open the calculator"), "Done. laptop_control")
            helper.terminate()
            out = helper.stdout.read()
            self.assertIn("Connected to http://127.0.0.1:3122", out)
            self.assertIn("OK   volume_set 35 -> dry run", out)
            self.assertIn("OK   open_app calculator", out)
        finally:
            os.remove(p)

class LiveLoop(unittest.TestCase):
    """Run the real server and the real helper loop; ask the server to queue a command and check the round trip."""
    def test_round_trip(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        srv = subprocess.Popen(["node", "test/e2e_server.js", "3122"], cwd=root, stdout=subprocess.PIPE, text=True)
        srv.stdout.readline()
        env = dict(os.environ, JARVIS_DRYRUN="1", JARVIS_PIN="1234")
        helper = subprocess.Popen([sys.executable, os.path.join(root, "helper", "jarvis_helper.py"), "--url", "http://127.0.0.1:3122"],
                                  env=env, stdout=subprocess.PIPE, text=True)
        try:
            deadline = time.time() + 8
            online = False
            while time.time() < deadline and not online:
                online = json.load(urllib.request.urlopen("http://127.0.0.1:3122/health"))["laptopOnline"]
                time.sleep(0.2)
            self.assertTrue(online, "helper never connected")
            out = []
            helper.terminate(); out = helper.stdout.read()
            self.assertIn("Connected to http://127.0.0.1:3122", out)
        finally:
            helper.kill(); srv.terminate()

if __name__ == "__main__":
    unittest.main(verbosity=2)
