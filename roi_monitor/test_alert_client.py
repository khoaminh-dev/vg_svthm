"""Test AlertManager bang may chu gia va dong ho gia (khong goi mang that). Chay: python test_alert_client.py"""
from alert_client import AlertManager, PENDING_LIMIT_SEC


class FakeClient:
    def __init__(self):
        self.triggers, self.statuses = [], []
        self.trigger_replies, self.status_replies = [], []   # hang doi tra loi; het thi dung mac dinh

    def trigger(self, event_id, kind, message, camera, dry_run=False):
        self.triggers.append((event_id, kind))
        return self.trigger_replies.pop(0) if self.trigger_replies else (200, {"ok": True, "recipients": 1})

    def status(self, event_id):
        self.statuses.append(event_id)
        return self.status_replies.pop(0) if self.status_replies else (200, {"ok": True, "acked": False})


def make(**kw):
    c = FakeClient()
    m = AlertManager(c, after_sec=5, beep=False, log=lambda s: None, **kw)
    return c, m


def run(m, state, t0, t1, dt=1.0):
    t = t0
    while t <= t1:
        m.update(state, t)
        m.step(t)
        t += dt


def test_snapshot_gui_kem_va_loi_chup_khong_chan_canh_bao():
    got = []

    class C(FakeClient):
        def trigger(self, event_id, kind, message, camera, dry_run=False, image=None):
            got.append(image)
            return super().trigger(event_id, kind, message, camera, dry_run)

    for snap, want in ((lambda: b"JPEG", b"JPEG"), (lambda: 1 / 0, None), (None, None)):
        c = C()
        m = AlertManager(c, after_sec=5, beep=False, log=lambda s: None)
        m.snapshot = snap
        run(m, "DANGER", 0, 6)
        assert c.triggers and got[-1] == want


def test_threshold():
    c, m = make()
    run(m, "DANGER", 0, 4)
    assert c.triggers == [], "chua du 5s khong duoc gui"
    run(m, "DANGER", 5, 6)
    assert len(c.triggers) == 1 and c.triggers[0][0].startswith("roi-") and c.triggers[0][1] == "danger"


def test_one_event_per_episode_and_ack():
    c, m = make()
    run(m, "DANGER", 0, 10)
    assert len(c.triggers) == 1 and m.ringing
    c.status_replies = [(200, {"ok": True, "acked": True, "acked_by": "Con"})]
    run(m, "DANGER", 11, 20)
    assert not m.ringing, "acked thi tat chuong"
    run(m, "DANGER", 21, 60)
    assert len(c.triggers) == 1, "acked roi khong gui lai trong cung dot"


def test_new_episode_after_normal():
    c, m = make()
    run(m, "DANGER", 0, 10)
    run(m, "NO_PERSON", 11, 12)
    run(m, "DANGER", 13, 25)
    assert len(c.triggers) == 2 and c.triggers[0][0] != c.triggers[1][0]


def test_network_error_retries_same_id():
    c, m = make()
    c.trigger_replies = [(0, {"error": "network"}), (0, {"error": "network"})]
    run(m, "DANGER", 0, 20)
    ids = {t[0] for t in c.triggers}
    assert len(c.triggers) >= 3 and len(ids) == 1, "loi mang: thu lai cung event_id"
    assert m.ringing


def test_429_retries_same_id_after_wait():
    c, m = make()
    c.trigger_replies = [(429, {"error": "cooldown", "retry_after": 10})]
    run(m, "DANGER", 0, 30)
    assert len({t[0] for t in c.triggers}) == 1
    assert len(c.triggers) == 2


def test_config_error_does_not_crash_and_keeps_ringing():
    c, m = make()
    c.trigger_replies = [(401, {"error": "unauthorized"})] * 5
    run(m, "DANGER", 0, 40)
    assert m.ringing


def test_pending_too_long_sends_new_event():
    c, m = make()
    run(m, "DANGER", 0, 5 + PENDING_LIMIT_SEC + 5)
    assert len(c.triggers) == 2 and c.triggers[0][0] != c.triggers[1][0]
    assert c.triggers[1][1] == "danger"


def test_status_404_resends_same_id():
    c, m = make()
    c.status_replies = [(404, {"error": "not_found"})]
    run(m, "DANGER", 0, 15)
    assert len(c.triggers) == 2 and c.triggers[0][0] == c.triggers[1][0]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok ", name)
    print("TAT CA DEU DAT")
