"""Tencent Cloud regions shown in the Initializr picker."""

from __future__ import annotations

REGIONS: tuple[tuple[str, str], ...] = (
    ("ap-guangzhou", "Guangzhou"),
    ("ap-shanghai", "Shanghai"),
    ("ap-nanjing", "Nanjing"),
    ("ap-beijing", "Beijing"),
    ("ap-chengdu", "Chengdu"),
    ("ap-chongqing", "Chongqing"),
    ("ap-hongkong", "Hong Kong (China)"),
    ("ap-singapore", "Singapore"),
    ("ap-tokyo", "Tokyo"),
    ("ap-seoul", "Seoul"),
    ("ap-bangkok", "Bangkok"),
    ("ap-jakarta", "Jakarta"),
    ("ap-mumbai", "Mumbai"),
    ("na-ashburn", "Virginia"),
    ("na-siliconvalley", "Silicon Valley"),
    ("eu-frankfurt", "Frankfurt"),
    ("sa-saopaulo", "Sao Paulo"),
)


def public_regions() -> list[dict[str, str]]:
    return [{"id": rid, "name": name} for rid, name in REGIONS]
