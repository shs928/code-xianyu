ARG WXCODE_BASE=blessing-wxcode:9e901f3
FROM ${WXCODE_BASE}

COPY decode_service.py /app/blessing_decode_service.py
CMD ["uvicorn", "blessing_decode_service:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--timeout-keep-alive", "75"]
