#!/usr/bin/env python3
"""Test stand-in for espeak-ng: reads text on stdin and writes a short WAV tone to stdout."""
import sys, struct, math
text = sys.stdin.read()
if not text.strip(): sys.exit(1)
rate = 16000; n = int(rate * 0.25)
data = b''.join(struct.pack('<h', int(8000 * math.sin(2 * math.pi * 220 * i / rate))) for i in range(n))
hdr = b'RIFF' + struct.pack('<I', 36 + len(data)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, rate, rate * 2, 2, 16) + b'data' + struct.pack('<I', len(data))
sys.stdout.buffer.write(hdr + data)
