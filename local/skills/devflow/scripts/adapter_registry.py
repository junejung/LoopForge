#!/usr/bin/env python3
import json
from pathlib import Path
from typing import Dict


SKILL_ROOT = Path(__file__).resolve().parent.parent
ADAPTER_ROOT = SKILL_ROOT / "adapters"
SKILLS_MANIFEST = json.loads((SKILL_ROOT.parent / "manifest.json").read_text(encoding="utf-8"))


def load_adapters() -> Dict[str, dict]:
    result = {}
    for path in sorted(ADAPTER_ROOT.glob("*/manifest.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        required = {
            "version", "id", "dispatch_tool", "topology", "required_tools",
            "stage_executor", "research_executor",
        }
        if not required.issubset(data):
            raise ValueError(f"adapter manifest is incomplete: {path}")
        adapter_id = data["id"]
        if data["version"] != "1.0":
            raise ValueError(f"unsupported adapter manifest version: {adapter_id}/{data['version']}")
        if adapter_id in result or path.parent.name != adapter_id:
            raise ValueError(f"duplicate adapter ID or directory mismatch: {adapter_id}")
        if not isinstance(data["required_tools"], list) or not data["required_tools"]:
            raise ValueError(f"invalid adapter tool list: {adapter_id}")
        if data["topology"] not in {"spawn", "team"}:
            raise ValueError(f"invalid adapter topology: {adapter_id}")
        if data["topology"] == "team" and not isinstance(data.get("team_name_prefix"), str):
            raise ValueError(f"team adapter is missing team_name_prefix: {adapter_id}")
        if not all(isinstance(data[key], str) and data[key] for key in ("stage_executor", "research_executor")):
            raise ValueError(f"invalid adapter executor definition: {adapter_id}")
        if not (path.parent / "adapter.md").is_file():
            raise ValueError(f"adapter description is missing: {adapter_id}")
        host_ids = set()
        for agent in data.get("host_agents", []):
            required_agent = {"id", "file", "description", "access"}
            if not isinstance(agent, dict) or not required_agent.issubset(agent):
                raise ValueError(f"host agent definition is incomplete: {adapter_id}")
            if agent["id"] in host_ids:
                raise ValueError(f"duplicate host agent ID: {adapter_id}/{agent['id']}")
            if agent["access"] not in {"read", "report", "write"}:
                raise ValueError(f"invalid host agent access: {adapter_id}/{agent['id']}")
            body = (path.parent / agent.get("body", f"agents/{agent['file']}")).resolve()
            if ADAPTER_ROOT.resolve() not in body.parents or not body.is_file():
                raise ValueError(f"host agent body is missing or out of bounds: {adapter_id}/{agent['file']}")
            host_ids.add(agent["id"])
        expected_ids = {data["stage_executor"], data["research_executor"]}
        if data.get("installation") and data.get("host_agents") and host_ids != expected_ids:
            raise ValueError(f"host executors do not match the manifest: {adapter_id}")
        if data.get("installation"):
            installation = data["installation"]
            required_install = {"project_dir", "agents_dir", "skills_dir", "skill_set"}
            if not isinstance(installation, dict) or not required_install.issubset(installation):
                raise ValueError(f"installation declaration is incomplete: {adapter_id}")
            skill_set = SKILLS_MANIFEST.get("skill_sets", {}).get(installation["skill_set"])
            if not isinstance(skill_set, list) or not skill_set:
                raise ValueError(f"unknown or empty skill set: {adapter_id}")
            for skill in skill_set:
                if not (SKILL_ROOT.parent / skill / "SKILL.md").is_file():
                    raise ValueError(f"skill set references a missing skill: {adapter_id}/{skill}")
        if adapter_id == "cursor":
            for agent in data["host_agents"]:
                frontmatter = agent.get("frontmatter", {})
                if set(frontmatter) - {"model", "readonly", "is_background"}:
                    raise ValueError(f"invalid Cursor agent frontmatter: {agent['id']}")
                if frontmatter.get("readonly") != (agent["access"] == "read"):
                    raise ValueError(f"Cursor agent read/write permissions are inconsistent: {agent['id']}")
        if adapter_id == "claude":
            for agent in data["host_agents"]:
                frontmatter = agent.get("frontmatter", {})
                allowed = {"model", "tools", "disallowedTools", "permissionMode", "skills"}
                if set(frontmatter) - allowed:
                    raise ValueError(f"invalid Claude agent frontmatter: {agent['id']}")
                if agent["access"] == "read" and frontmatter.get("permissionMode") != "plan":
                    raise ValueError(f"Claude read-only agents must use plan mode: {agent['id']}")
        result[adapter_id] = data
    if not result:
        raise ValueError("no adapters available")
    return result


ADAPTERS = load_adapters()
DISPATCH_TOOLS = {adapter_id: item["dispatch_tool"] for adapter_id, item in ADAPTERS.items()}
STAGE_EXECUTORS = {adapter_id: item["stage_executor"] for adapter_id, item in ADAPTERS.items()}
RESEARCH_EXECUTORS = {adapter_id: item["research_executor"] for adapter_id, item in ADAPTERS.items()}
TOPOLOGIES = {adapter_id: item["topology"] for adapter_id, item in ADAPTERS.items()}
TEAM_NAME_PREFIXES = {
    adapter_id: item.get("team_name_prefix") for adapter_id, item in ADAPTERS.items()
}
