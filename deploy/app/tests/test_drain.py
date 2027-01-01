"""Tests for drain.sh and the roll-out that lets live calls end:
python3 -m unittest discover -s deploy/app/tests

Liam, 11-30: "go with the quick fix for meetings during deploys"
(docs/plans/agent-joins-meetings.md §9, option B). The live calls (the person's phone
calls and the meeting agent's meetings) run in the worker; a roll-out stops the old
worker with a grace long enough for the longest meeting, and the stop takes only as
long as its calls do. These check:

  - drain.sh, with docker replaced by a small script: it says how many calls it waits
    for (and nothing when there are none), keeps saying so while it waits, stops with
    the grace it was given, and removes the container;
  - that the pieces agree: the proxy sends the call routes to the worker, compose and
    deploy.sh give the worker the same grace, --now gives it 900 s, the marker folder
    is the one the app writes, and entrypoint.sh clears it;
  - deploy.sh's arguments: --now with any mode, and one mode at a time.

No Docker, root or network.
"""
import os
import re
import stat
import subprocess
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.dirname(os.path.dirname(HERE))
DRAIN = os.path.join(HERE, "drain.sh")
DEPLOY = os.path.join(HERE, "deploy.sh")

# docker, as drain.sh calls it. $FAKE/count: the calls the container holds (none: the
# container can't be asked); $FAKE/stop-seconds: how long the stop takes.
FAKE_DOCKER = """#!/usr/bin/env bash
echo "$*" >>"$FAKE/calls"
case "$1" in
exec)
	[ -e "$FAKE/count" ] || exit 1
	cat "$FAKE/count"
	;;
stop)
	sleep "$(cat "$FAKE/stop-seconds" 2>/dev/null || echo 0)"
	echo 0 >"$FAKE/count"
	;;
rm) ;;
*) exit 2 ;;
esac
"""


def read(path):
    with open(path) as f:
        return f.read()


class Drain(unittest.TestCase):
    def setUp(self):
        self.fake = tempfile.mkdtemp()
        bin_dir = os.path.join(self.fake, "bin")
        os.mkdir(bin_dir)
        docker = os.path.join(bin_dir, "docker")
        with open(docker, "w") as f:
            f.write(FAKE_DOCKER)
        os.chmod(docker, os.stat(docker).st_mode | stat.S_IEXEC)
        self.env = {"PATH": bin_dir + os.pathsep + os.environ["PATH"], "FAKE": self.fake}

    def write(self, name, value):
        with open(os.path.join(self.fake, name), "w") as f:
            f.write(value)

    def drain(self, grace="5700", **extra):
        started = time.monotonic()
        out = subprocess.run(["bash", DRAIN, "c0ffee", grace], env={**self.env, **extra}, capture_output=True, text=True, timeout=60)
        return out, time.monotonic() - started

    def calls(self):
        return read(os.path.join(self.fake, "calls")).splitlines()

    def test_with_no_live_call_it_says_nothing_and_stops_at_once(self):
        self.write("count", "0\n")
        out, took = self.drain()
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(out.stdout, "")
        self.assertIn("stop -t 5700 c0ffee", self.calls())
        self.assertIn("rm c0ffee", self.calls())
        self.assertLess(took, 5)

    def test_it_says_how_many_calls_it_waits_for_and_how_to_cut_them(self):
        self.write("count", "2\n")
        out, _ = self.drain()
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertRegex(out.stdout, r"waiting for 2 live calls \(meetings, phone calls\) to end in the old container, for up to 95 min\. Run deploy\.sh with --now to cut them instead\.")

    def test_one_call_is_one_call(self):
        self.write("count", "1\n")
        out, _ = self.drain(grace="900")
        self.assertIn("waiting for 1 live call (", out.stdout)
        self.assertIn("for up to 15 min", out.stdout)

    def test_it_keeps_saying_so_while_it_waits(self):
        self.write("count", "1\n")
        self.write("stop-seconds", "3")
        # The count is read before the stop, and the stop (here) ends the call: the
        # report while waiting reads it once more.
        script = os.path.join(self.fake, "bin", "docker")
        with open(script) as f:
            body = f.read()
        with open(script, "w") as f:
            f.write(body.replace('	echo 0 >"$FAKE/count"\n', '	sleep 0\n'))
        out, took = self.drain(DRAIN_REPORT_SECONDS="1")
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertRegex(out.stdout, r"still waiting for 1 live call to end \(0 min so far\)")
        self.assertGreaterEqual(took, 2.5)

    def test_a_container_that_cannot_be_asked_counts_as_none(self):
        out, _ = self.drain()
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(out.stdout, "")
        self.assertIn("rm c0ffee", self.calls())


class ThePiecesAgree(unittest.TestCase):
    def test_the_proxy_sends_the_live_calls_to_the_worker(self):
        caddy = read(os.path.join(HERE, "proxy", "Caddyfile"))
        m = re.search(r"@calls path ([^\n]+)\n\thandle @calls \{\n\t\timport service (\w+)\n\t\}", caddy)
        self.assertIsNotNone(m, "no @calls route")
        self.assertEqual(m.group(1).split(), ["/api/calls/live", "/api/calls/meeting/status", "/api/account/calls/try"])
        self.assertEqual(m.group(2), "worker")
        # Before the catch-all, which sends the rest to web.
        self.assertLess(caddy.index("@calls path"), caddy.index("\thandle {\n\t\timport service web"))

    def test_compose_and_deploy_give_the_worker_the_same_grace_and_it_covers_the_longest_meeting(self):
        compose = read(os.path.join(HERE, "compose.yaml"))
        m = re.search(r"\n  worker:\n(?:    .*\n|\n)*?    stop_grace_period: (\d+)s", compose)
        self.assertIsNotNone(m)
        deploy = read(DEPLOY)
        grace = int(re.search(r"\nWORKER_GRACE=(\d+)\n", deploy).group(1))
        self.assertEqual(int(m.group(1)), grace)
        # MEETING_AGENT_MAX_MINUTES is at most 90 (web/src/lib/meeting-agent/settings.ts).
        cap = int(re.search(r"MEETING_AGENT_MAX_MINUTES_CAP = (\d+)", read(os.path.join(ROOT, "web/src/lib/meeting-agent/settings.ts"))).group(1))
        self.assertGreater(grace, cap * 60)
        self.assertEqual(int(re.search(r"\nWORKER_GRACE_NOW=(\d+)\n", deploy).group(1)), 900)

    def test_the_worker_is_stopped_after_web_through_drain(self):
        deploy = read(DEPLOY)
        body = deploy[deploy.index("rollout() {"):]
        self.assertLess(body.index("roll_start worker"), body.index("roll web 120"))
        self.assertLess(body.index("roll web 120"), body.index('roll_finish worker "$WORKER_GRACE"'))
        self.assertIn('roll_finish worker "$WORKER_GRACE_NOW"', body)
        self.assertIn('./drain.sh "$id" "$grace"', deploy)

    def test_the_marker_folder_is_the_apps_and_the_entrypoint_clears_it(self):
        app = read(os.path.join(ROOT, "web/src/lib/calls/in-flight.ts"))
        folder = re.search(r"LIVE_CALLS_DIR = '([^']+)'", app).group(1)
        self.assertIn(folder, read(DRAIN))
        self.assertIn(f"rm -rf {folder}", read(os.path.join(HERE, "entrypoint.sh")))


class DeployArguments(unittest.TestCase):
    def run_deploy(self, *args):
        # NI_DEPLOY_ARGS_ONLY=1: deploy.sh reads its arguments, says what it read, and
        # stops there, so no test can start a deploy (not even as root beside a .env).
        env = {"PATH": os.environ["PATH"], "NI_DEPLOY_ARGS_ONLY": "1"}
        return subprocess.run(["bash", DEPLOY, *args], env=env, capture_output=True, text=True, timeout=30)

    def test_now_goes_with_any_mode(self):
        for args, wanted in (
            ([], "mode=deploy now=0"),
            (["--now"], "mode=deploy now=1"),
            (["--now", "--no-build"], "mode=no-build now=1"),
            (["--rollback", "--now"], "mode=rollback now=1"),
            (["--build-only"], "mode=build-only now=0"),
        ):
            out = self.run_deploy(*args)
            self.assertEqual(out.returncode, 0, out.stderr)
            self.assertEqual(out.stdout.strip(), wanted, args)

    def test_one_mode_at_a_time_and_nothing_unknown(self):
        self.assertIn("one of --no-build, --rollback and --build-only at a time", self.run_deploy("--no-build", "--rollback").stderr)
        self.assertIn("unknown option --later", self.run_deploy("--later").stderr)

    def test_help_names_now(self):
        out = self.run_deploy("--help")
        self.assertEqual(out.returncode, 0)
        self.assertIn("--now", out.stdout)


if __name__ == "__main__":
    unittest.main()
