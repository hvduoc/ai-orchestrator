# AI Orchestrator Copilot Instructions

This document provides essential context for AI agents working with the AI Orchestrator codebase.

## Project Overview

AI Orchestrator is a GitHub automation system that orchestrates multi-step AI workflows for issues and pull requests. It uses multiple AI models (Gemini, OpenAI) to:

1. Generate development plans from issues
2. Design system architecture 
3. Create implementation stubs
4. Perform automated code review

## Key Components

- `app.js`: Web server handling GitHub webhooks
- `worker.js`: Background job processor for GitHub events
- `github.js`: GitHub API client wrapper
- `state.js`: Database operations using Prisma
- `ai/clients.js`: AI model API clients

## Core Workflows

### Issue Planning Flow
1. New issue triggers planning via Gemini (`callGeminiPlanner`)
2. Plan review uses label `status:planning-review`
3. Approval via `plan:approved` label triggers architecture design

### Architecture Design Flow
1. Triggered by `plan:approved` label
2. Uses OpenAI to generate `ARCHITECTURE.md`
3. Creates PR with architecture design
4. Upon merge, generates implementation stub PR

### Implementation Review Flow
1. Auto-reviews PRs with names containing "khung sườn implement"
2. QA review via OpenAI (`callOpenAIQA`)
3. Auto-merges when CI and QA checks pass

## Development Patterns

### Database (Prisma)
- SQLite for development (`DATABASE_URL`)
- Key models: `requests`, `runs`, `links`, `deliveries`
- JSON fields stored as stringified text

### Environment Configuration
Required env vars:
```
GITHUB_TOKEN=
REDIS_URL=
DATABASE_URL=
GEMINI_API_KEY=
OPENAI_API_KEY=
```
Optional: `MOCK_MODE=true` for development without API keys

### Queue Processing
- Uses BullMQ with Redis
- Main queue: 'events'
- Job types: 'gh-event'

### Error Handling
- API errors are caught and commented on GitHub
- Failed jobs retry up to 3 times
- Run status tracked in database

### Testing
Node.js native test framework:
```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
```

## Common Tasks

### Adding New AI Provider
1. Add client in `ai/clients.js`
2. Include MOCK_MODE support
3. Add environment variables
4. Update handler in `worker.js`

### Adding New GitHub Event Handler
1. Add event type check in worker
2. Implement handler function
3. Update database schema if needed
4. Add mock responses for development
