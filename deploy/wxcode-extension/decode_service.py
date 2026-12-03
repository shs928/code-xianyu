"""Add image decoding and larger vector output to the private wxcode service."""

import asyncio
import base64
from io import BytesIO
from pathlib import Path
import tempfile
from typing import Annotated

from fastapi import File, Request, UploadFile
from fastapi.responses import JSONResponse
from PIL import Image, ImageOps, UnidentifiedImageError

from app.errors import AppError
from app.generator import Generator
from app.server import create_app

MAX_IMAGE_BYTES = 2 * 1024 * 1024
MAX_IMAGE_SIDE = 4096
SCAN_IMAGE_SIDE = 1800
OUTPUT_SIZE = 1200


class WorkbenchGenerator(Generator):
    def _run(self, command, work, *, models=False, timeout=90):
        if command[0] == self.renderer:
            command = [command[0], "-w", str(OUTPUT_SIZE), "-h", str(OUTPUT_SIZE), *command[1:]]
        return super()._run(command, work, models=models, timeout=timeout)


generator = WorkbenchGenerator()
app = create_app(generator)


def normalized_image(raw, destination):
    try:
        with Image.open(BytesIO(raw)) as image:
            if (
                image.format not in {"PNG", "JPEG", "WEBP"}
                or image.n_frames != 1
                or max(image.size) > MAX_IMAGE_SIDE
            ):
                raise AppError("INVALID_IMAGE", "请上传每边不超过 4096 像素的静态 PNG、JPEG 或 WebP。", 400)

            image.thumbnail((SCAN_IMAGE_SIDE, SCAN_IMAGE_SIDE), Image.Resampling.LANCZOS)
            oriented = ImageOps.exif_transpose(image)
            rgba = oriented.convert("RGBA")
            background = Image.new("RGB", rgba.size, "white")
            background.paste(rgba, mask=rgba.getchannel("A"))
            background.save(destination, format="PNG")
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as error:
        raise AppError("INVALID_IMAGE", "无法读取图片，请上传完整的 PNG、JPEG 或 WebP。", 400) from error


def decode_image(raw):
    with tempfile.TemporaryDirectory(prefix="wxcode-upload-", dir=generator.temporary) as directory:
        prepared = Path(directory) / "image.png"
        normalized_image(raw, prepared)
        try:
            payload = generator.decode(prepared)
        except AppError as error:
            if error.code != "RUNTIME_ERROR" or error.__cause__ is not None:
                raise
            raise AppError("NO_WX_CODE", "无法识别葵花码，请尝试上传原图或裁剪到码图区域。", 422) from error

    if not payload or len(payload) > 4096:
        raise AppError("NO_WX_CODE", "未能读取有效的葵花码内容。", 422)
    try:
        return {"text": payload.decode("utf-8"), "encoding": "utf-8"}
    except UnicodeDecodeError:
        return {"text": base64.b64encode(payload).decode("ascii"), "encoding": "base64"}


@app.post("/api/decode")
async def decode(request: Request, image: Annotated[UploadFile, File()]):
    try:
        raw = await image.read(MAX_IMAGE_BYTES + 1)
    finally:
        await image.close()
    if len(raw) > MAX_IMAGE_BYTES:
        raise AppError("INVALID_IMAGE", "码图最大为 2 MB。", 413)

    slot = request.app.state.slot
    try:
        await asyncio.wait_for(slot.acquire(), timeout=0.1)
    except TimeoutError as error:
        raise AppError("BUSY", "葵花码服务繁忙，请稍后重试。", 503) from error
    try:
        job = asyncio.create_task(asyncio.to_thread(decode_image, raw))
        try:
            result = await asyncio.shield(job)
        except asyncio.CancelledError:
            await job
            raise
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    finally:
        slot.release()
