"""Exercise the packaged desktop MCP on an isolated Xvfb display, never the user's desktop."""
import base64
import io
import json
import os
import subprocess
import tkinter as tk
from PIL import Image

assert os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("DISPLAY")
window = tk.Tk()
window.geometry("440x180+60+60")
entry = tk.Entry(window, font=("TkDefaultFont", 20))
entry.pack(fill="x", padx=20, pady=30)
window.update()
window.focus_force()
window.update()
agent = subprocess.Popen(["node", "plugin/server.mjs", "--desktop-only"],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
def call(number, method, params):
    message = {"jsonrpc":"2.0", "method":method, "params":params}
    if number:
        message["id"] = number
    print(json.dumps(message), file=agent.stdin, flush=True)
    if number:
        answer = json.loads(agent.stdout.readline())
        assert answer["id"] == number and "result" in answer and not answer["result"].get("isError"), str(answer)[:240]
        return answer["result"]

try:
    call(1, "initialize", {"protocolVersion":"2025-06-18","clientInfo":{"name":"pata-test","version":"1"},"capabilities":{}})
    call(None, "notifications/initialized", {})
    def capture(i):
        data = call(i, "tools/call", {"name":"desktop_screen","arguments":{}})["content"][0]["data"]
        return Image.open(io.BytesIO(base64.b64decode(data))).convert("RGB")
    before = capture(2)
    x,y = entry.winfo_rootx()+30,entry.winfo_rooty()+15
    for i,action in enumerate([{"kind":"click","x":x,"y":y},{"kind":"type","text":"Pata42"}], 3):
        call(i, "tools/call", {"name":"desktop_input","arguments":{"action":action}})
        window.update()
    assert entry.get() == "Pata42"
    assert before.tobytes() != capture(5).tobytes()
    print("Desktop MCP: screenshot, click, keyboard and visible change OK")
finally:
    agent.terminate()
    agent.wait(timeout=5)
    window.destroy()
