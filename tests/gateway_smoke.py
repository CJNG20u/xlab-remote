"""Exercise gateway routing against isolated xlab-remote processes."""

import asyncio
import os
import sys
from pathlib import Path

from aiohttp import ClientSession, ClientTimeout, FormData


async def require_status(client, url, status, **kwargs):
    async with client.get(url, **kwargs) as response:
        assert response.status == status, (url, response.status)
        return await response.read()


async def check_tv(client, prefix, directory):
    health = await require_status(client, prefix + "/api/health", 200)
    assert b'"ok": true' in health
    path = str(directory / f"{directory.name}.txt")
    content = await require_status(client, prefix + "/api/files/download", 200, params={"path": path})
    assert content == f"{directory.name}\n".encode(), content

    filename = f"upload-{directory.name}.bin"
    form = FormData()
    form.add_field("file", b"x" * (2 * 1024 * 1024), filename=filename)
    async with client.post(prefix + "/api/files/upload", params={"path": str(directory)}, data=form) as response:
        assert response.status == 200, await response.text()
    assert (directory / filename).stat().st_size == 2 * 1024 * 1024
    (directory / filename).unlink()

    async with client.ws_connect(prefix + "/ws/control") as control:
        assert (await control.receive_json(timeout=5))["type"] == "status"

    async with client.post(prefix + "/api/terminal/new") as response:
        assert response.status == 200, await response.text()
        session = (await response.json())["session"]
    async with client.ws_connect(prefix + "/ws/terminal", params={"session": session}) as terminal:
        assert await terminal.receive_str(timeout=5)
        history = await require_status(client, prefix + "/api/terminal/history", 200, params={"session": session})
        assert b'"text"' in history


async def main(directory, mode):
    async with ClientSession("http://127.0.0.1:8080", timeout=ClientTimeout(total=10)) as client:
        if mode == "single":
            await require_status(client, "/api/devices", 404)
            await check_tv(client, "", directory / "living")
            return

        async with client.get("/api/devices") as response:
            assert response.status == 200
            assert response.headers["X-XLAB-Wake-Device"] == "living"
            devices = await response.json()
        assert [(d["id"], d["name"], d["online"]) for d in devices] == [
            ("living", "Living Room", True), ("bedroom", "Bedroom", mode != "offline"),
        ]
        assert devices[0]["hostname"]
        if mode == "offline":
            assert devices[1]["hostname"] is None
            return

        headers = {"Authorization": "Bearer " + os.environ["XLAB_WOL_TOKEN"]}
        for device_id, status in (("bedroom", 403), ("living", 200)):
            headers["X-XLAB-Wake-Device"] = device_id
            async with client.post("/api/wake/config/status", headers=headers) as response:
                assert response.status == status

        await require_status(client, "/api/health", 404)
        await require_status(client, "/d/missing/api/health", 404)
        await check_tv(client, "/d/living", directory / "living")
        await check_tv(client, "/d/bedroom", directory / "bedroom")


if __name__ == "__main__":
    asyncio.run(main(Path(sys.argv[1]), sys.argv[2]))
