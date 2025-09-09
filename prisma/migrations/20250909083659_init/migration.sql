-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_links" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "request_id" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "metadata" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "links_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_links" ("created_at", "id", "kind", "metadata", "request_id", "url") SELECT "created_at", "id", "kind", "metadata", "request_id", "url" FROM "links";
DROP TABLE "links";
ALTER TABLE "new_links" RENAME TO "links";
CREATE TABLE "new_requests" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "repo_owner" TEXT NOT NULL,
    "repo_name" TEXT NOT NULL,
    "issue_number" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "title" TEXT,
    "labels" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);
INSERT INTO "new_requests" ("created_at", "id", "issue_number", "labels", "repo_name", "repo_owner", "state", "title", "updated_at") SELECT "created_at", "id", "issue_number", "labels", "repo_name", "repo_owner", "state", "title", "updated_at" FROM "requests";
DROP TABLE "requests";
ALTER TABLE "new_requests" RENAME TO "requests";
CREATE UNIQUE INDEX "requests_repo_owner_repo_name_issue_number_key" ON "requests"("repo_owner", "repo_name", "issue_number");
CREATE TABLE "new_runs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "request_id" INTEGER NOT NULL,
    "step" TEXT NOT NULL,
    "provider" TEXT,
    "input" TEXT,
    "output" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "runs_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_runs" ("created_at", "error", "id", "input", "output", "provider", "request_id", "status", "step", "updated_at") SELECT "created_at", "error", "id", "input", "output", "provider", "request_id", "status", "step", "updated_at" FROM "runs";
DROP TABLE "runs";
ALTER TABLE "new_runs" RENAME TO "runs";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
