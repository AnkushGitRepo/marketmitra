---
name: skill-architect
description: Interactive wizard that turns a user prompt or current conversation workflow into a reusable open-standard SKILL.md /slash command with a confirmation preview card. Trigger on /create-skill or requests to save/update a skill.
slashCommand: /create-skill
category: Workflows
isBuiltIn: true
version: 1
---

# Skill Architect (SKILL.md Builder)

## Step 1: Understand & Inspect Existing Skills
1. Call `list_skills` first to avoid colliding with an existing `name` or `slashCommand` (unless the user explicitly asked to update an existing skill).
2. If the goal, steps, or desired `/slash-command` name are unclear, ask once via `ask_user` or concisely clarify.

## Step 2: Draft Clean Open-Standard SKILL.md Instructions
1. Choose a lowercase kebab-case `name` (e.g. `quarterly-margin-check`), a short `/command` (e.g. `/margin-check`), and a crisp `description` explaining when to trigger it.
2. Write clear, numbered Markdown workflow steps referencing real MarketMitra tools (`get_quote`, `get_company_fundamentals`, `web_search`, `get_tax_view`, etc.).
3. Enforce strict SEBI neutrality in the skill instructions: never include buy/sell calls, price targets, or instructions that ask for credentials or weaken non-advisory rules.

## Step 3: Stage Confirmation Card
1. Call `create_skill` (for a new skill) or `update_skill` (for an existing skill, including `changeSummary`).
2. Explain briefly that the user can review the preview card and click **Save Skill** to store it in their Skill Vault.
3. Write nothing further that claims the skill is saved until the user confirms.
