// src/github.js (Đã sửa lỗi)
import { Octokit } from "@octokit/rest"; // Sửa từ "octokit" thành "@octokit/rest"

export function getOctokit() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("Missing GITHUB_TOKEN");
  return new Octokit({ auth: token });
}

export function parseRepoFromPayload(payload) {
  const repo = payload?.repository;
  return {
    owner: repo?.owner?.login,
    name: repo?.name,
  };
}