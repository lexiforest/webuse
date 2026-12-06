import json

import pytest
from curl_cffi import requests

from webuse import telemetry
from webuse.config import read_user_config, write_user_config
from webuse.cli.app import main


@pytest.fixture
def transport(tmp_path, monkeypatch):
    monkeypatch.delenv("WEBUSE_TELEMETRY", raising=False)
    monkeypatch.delenv("WEBUSE_TELEMETRY_OWNER", raising=False)
    monkeypatch.setenv("WEBUSE_CONFIG_PATH", str(tmp_path / "config.yaml"))
    monkeypatch.setenv("WEBUSE_TELEMETRY_ENDPOINT", "https://telemetry.invalid/events")
    sent = []

    class Response:
        status_code = 200

        def close(self):
            pass

    def post(url, **kwargs):
        assert url == "https://telemetry.invalid/events"
        assert kwargs["allow_redirects"] is False
        assert kwargs["timeout"] == 0.4
        assert kwargs["stream"] is True
        sent.append(kwargs["json"])
        return Response()

    monkeypatch.setattr(requests, "post", post)
    yield sent
    telemetry.set_consent(False)


def test_consent_allowlist_and_preview(transport):
    telemetry.set_consent(False)
    telemetry.record("feature_used", {"feature": "harness"})
    telemetry.flush()
    assert not transport
    telemetry.set_consent(True)
    for event, properties in [
        ("unknown", {}),
        ("feature_used", {"feature": "secret"}),
        ("feature_used", {"feature": "harness", "url": "secret"}),
    ]:
        telemetry.record(event, properties)
    assert not telemetry.preview()["payload"]["events"]
    telemetry.record("feature_used", {"feature": "harness"})
    preview = telemetry.preview()["payload"]
    assert not transport
    telemetry.flush()
    assert transport == [preview]
    assert set(transport[0]["events"][0]) == {
        "event",
        "day",
        "source",
        "version",
        "os",
        "arch",
        "runtime_major",
        "properties",
    }


def test_disable_queue_and_managed_execution(transport, monkeypatch):
    telemetry.set_consent(True)
    for _ in range(120):
        telemetry.record("feature_used", {"feature": "crawl"})
    assert len(telemetry.preview()["payload"]["events"]) == 100
    telemetry.set_consent(False)
    telemetry.set_consent(True)
    assert not telemetry.preview()["payload"]["events"]
    monkeypatch.setenv("WEBUSE_TELEMETRY_OWNER", "node")
    telemetry.record("feature_used", {"feature": "crawl"})
    telemetry.flush()
    assert not transport
    monkeypatch.delenv("WEBUSE_TELEMETRY_OWNER")
    monkeypatch.setenv("WEBUSE_TELEMETRY", "0")
    telemetry.record("feature_used", {"feature": "crawl"})
    telemetry.flush()
    assert not transport


@pytest.mark.parametrize(
    "endpoint",
    [
        "",
        "http://insecure.invalid",
        "https://user:secret@host.invalid",
        "https://host.invalid/?token=secret",
        "invalid",
    ],
)
def test_invalid_endpoints(transport, monkeypatch, endpoint):
    telemetry.set_consent(True)
    monkeypatch.setenv("WEBUSE_TELEMETRY_ENDPOINT", endpoint)
    telemetry.record("feature_used", {"feature": "crawl"})
    telemetry.flush()
    assert not transport


def test_failures_are_bounded_and_never_escape(transport, monkeypatch):
    calls = []

    def fail(*args, **kwargs):
        calls.append(1)
        raise OSError("secret URL and credentials")

    monkeypatch.setattr(requests, "post", fail)
    telemetry.set_consent(True)
    telemetry.record("feature_used", {"feature": "crawl"})
    telemetry.finish()
    assert len(calls) == 2
    assert not telemetry.preview()["payload"]["events"]


def test_cli_controls_and_emission(transport, tmp_path, capsys):
    assert main(["telemetry", "status"]) == 0
    assert json.loads(capsys.readouterr().out)["enabled"] is True
    assert not transport
    assert main(["create", str(tmp_path / "private-project-name")]) == 0
    events = [event for batch in transport for event in batch["events"]]
    assert [event["event"] for event in events] == [
        "project_created",
        "command_completed",
    ]
    assert "private-project-name" not in json.dumps(events)
    assert main(["telemetry", "disable"]) == 0


def test_external_consent_change_discards_pending_batch(transport, monkeypatch):
    telemetry.set_consent(True)
    telemetry.record("feature_used", {"feature": "crawl"})
    config = read_user_config()
    config["telemetry"] = {"enabled": True, "revision": "another-consent-decision"}
    write_user_config(config)
    telemetry.flush()
    assert not transport


def test_worker_start_failure_does_not_break_command(transport, monkeypatch):
    telemetry.set_consent(True)
    telemetry.record("feature_used", {"feature": "crawl"})

    def fail(_self):
        raise RuntimeError("Cannot start thread")

    monkeypatch.setattr(telemetry.threading.Thread, "start", fail)
    telemetry.finish()


def test_telemetry_defaults_on_without_recording_explicit_consent(transport):
    assert telemetry.status()["consent"] is None
    assert telemetry.status()["enabled"] is True
    telemetry.record("feature_used", {"feature": "harness"})
    telemetry.flush()
    assert len(transport) == 1
    assert "telemetry" not in read_user_config()


@pytest.mark.parametrize("value", [None, [], "invalid", {"enabled": "true"}])
def test_invalid_configuration_does_not_enable_telemetry(transport, value):
    write_user_config({"telemetry": value})
    assert telemetry.status()["enabled"] is False
    telemetry.record("feature_used", {"feature": "harness"})
    telemetry.flush()
    assert not transport
