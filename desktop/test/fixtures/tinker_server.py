"""A stand-in for Tinker's web service on this Mac, for the real tinker package to talk to (TINKER_BASE_URL): enough of its
API to train, save, sample and delete, and to go wrong in the ways it does. Nothing leaves this Mac, and no key is checked
but the made-up ones below.

    with Tinker(tokens=[[1, 2], [3]]) as t: ...    # what it writes, in turn (the last one again after that)
    t.url; t.asked: (method, path, body as sent)
    trouble: "key" (401), "balance" (402), "gone" (404 for the model), "busy" (429), "queue" (it never comes to an answer)
"""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Tinker:
    def __init__(self, tokens=((1, 2),), trouble=None):
        self.tokens, self.trouble, self.asked, self.answers = [list(t) for t in tokens], trouble, [], {}
        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def send(self, body, status=200, kind="application/json"):
                data = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def handle_any(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                outer.asked.append((self.command, self.path.split("?")[0], body))
                self.send(*outer.answer(self.command, self.path.split("?")[0], body))

            do_GET = do_POST = do_DELETE = do_PUT = handle_any

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"

    def __enter__(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()

    def passed(self):
        """What a key is traded for, as the real service does: a token good for an hour. Its signature is nobody's."""
        import base64
        import time
        part = lambda o: base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")
        return f"{part({'alg': 'none'})}.{part({'iat': int(time.time()), 'exp': int(time.time()) + 3600})}.made-up"

    def later(self, answer):
        """An answer asked for with retrieve_future, as everything slow is."""
        name = f"req-{len(self.answers)}"
        self.answers[name] = answer
        return {"request_id": name}

    def answer(self, method, path, body):
        from tinker.proto import tinker_public_pb2 as pb
        said = json.loads(body) if body[:1] == b"{" else {}
        at = path.removeprefix("/api/v1/")
        if self.trouble == "key" and at not in ("healthz",): return {"detail": "Invalid API key"}, 401
        if at == "client/config": return ({"pjwt_auth_enabled": True},)
        if at == "auth/token": return ({"jwt": self.passed()},)
        if at == "client/dynamic_config": return ({},)
        if self.trouble == "balance": return {"detail": "Billing is not set up"}, 402
        if at == "get_server_capabilities": return ({"supported_models": [{"model_name": "thinkingmachines/Inkling-2-Mini"}]},)
        if at == "create_session": return ({"type": "create_session", "session_id": "s1"},)
        if at == "create_sampling_session":
            if self.trouble == "gone": return {"detail": "Model path not found"}, 404
            return ({"type": "create_sampling_session", "sampling_session_id": "ss1"},)
        if at.startswith("samplers/"): return ({"sampler_id": "ss1", "base_model": "thinkingmachines/Inkling-2-Mini"},)
        if at == "asample":
            if self.trouble == "busy": return {"detail": "Too many requests"}, 429
            tokens = self.tokens.pop(0) if len(self.tokens) > 1 else self.tokens[0]
            import array
            out = pb.SampleResponse(sequences=[pb.SampledSequence(stop_reason=pb.STOP_REASON_STOP, tokens=array.array("i", tokens).tobytes())])
            return ({**self.later(out.SerializeToString()), "sample_sequence_ids": ["q1"]},)
        if at == "create_model": return (self.later({"type": "create_model", "model_id": "run-1"}),)
        if at == "get_info": return ({"type": "get_info", "model_id": "run-1", "model_data": {"model_name": "thinkingmachines/Inkling-2-Mini"}},)
        if at == "forward_backward":
            return (self.later(pb.ForwardBackwardOutput(loss_fn_output_type="ArrayRecord", metrics={"loss:sum": 2.0}).SerializeToString()),)
        if at == "optim_step": return (self.later({"metrics": {}}),)
        if at == "save_weights": return (self.later({"type": "save_weights", "path": f"tinker://run-1/weights/{said.get('path')}"}),)
        if at == "save_weights_for_sampler": return (self.later({"type": "save_weights_for_sampler", "path": f"tinker://run-1/sampler_weights/{said.get('path')}"}),)
        if at == "load_weights": return (self.later({"type": "load_weights", "path": said.get("path"), "model_id": "run-1"}),)
        if at == "retrieve_future":
            if self.trouble == "queue": return ({"type": "try_again", "queue_state": "paused_capacity", "queue_state_reason": "short on capacity"},)
            a = self.answers[said["request_id"]]
            return (a, 200, "application/x-protobuf") if isinstance(a, bytes) else (a,)
        return ({},)
