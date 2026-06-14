import path from "path";
import fs from "fs";
import { runLarkCli } from "./lark-cli.mjs";

export const DEFAULT_ROOT_FOLDER_TOKEN = "Flq1f4x0plKjmIdC3tDcDbfynFf";

function larkContentArg(contentPath) {
  const absPath = path.resolve(contentPath);
  const rel = path.relative(process.cwd(), absPath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw Object.assign(
      new Error(
        "Markdown path must be relative to process.cwd() for lark-cli @file: " + absPath,
      ),
      { code: "markdown_path_not_relative" },
    );
  }
  return "@" + rel.split(path.sep).join("/");
}

function assertRunDate(runDate) {
  const parts = String(runDate ?? "").split("-");
  if (parts.length !== 3) {
    throw Object.assign(new Error("Invalid run date (expected YYYY-MM-DD): " + runDate), {
      code: "invalid_run_date",
    });
  }
  const [year, month, day] = parts;
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    !Number.isInteger(d) ||
    year.length !== 4 ||
    month.length !== 2 ||
    day.length !== 2 ||
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > 31
  ) {
    throw Object.assign(new Error("Invalid run date (expected YYYY-MM-DD): " + runDate), {
      code: "invalid_run_date",
    });
  }
}

export function parseRunDateParts(runDate) {
  assertRunDate(runDate);
  const [year, month, day] = String(runDate).split("-");
  return {
    runDate,
    year,
    month,
    day,
    yearName: year,
    monthName: month,
    docTitle: runDate,
  };
}

function extractFiles(payload) {
  if (!payload) return [];
  if (Array.isArray(payload.data?.files)) return payload.data.files;
  if (Array.isArray(payload.files)) return payload.files;
  return [];
}

export function listFolderChildren(folderToken) {
  const payload = runLarkCli([
    "drive",
    "files",
    "list",
    "--params",
    JSON.stringify({ folder_token: folderToken, page_size: 200 }),
    "--page-all",
  ]);
  return extractFiles(payload);
}

export function findChildByTitle(children, title, { kind } = {}) {
  const normalized = String(title ?? "");
  return (children || []).find((entry) => {
    if (entry?.name !== normalized) return false;
    if (kind === "folder") return entry.type === "folder";
    if (kind === "doc") return entry.type === "docx" || entry.type === "doc";
    return true;
  });
}

function pushOperation(operations, operation) {
  operations.push(operation);
  return operation;
}

export async function ensureFolder(
  parentToken,
  title,
  { dryRun = false, operations = [], skipList = false, plannedParent = null } = {},
) {
  if (dryRun && skipList) {
    pushOperation(operations, {
      op: "create_folder",
      action: "plan",
      parent_token: null,
      planned_parent_name: plannedParent,
      name: title,
      folder_token: null,
      dry_run: true,
    });
    return { token: null, created: true, planned: true };
  }
  if (!parentToken) {
    throw Object.assign(new Error("ensureFolder requires parentToken"), { code: "invalid_parent_token" });
  }
  const children = listFolderChildren(parentToken);
  const existing = findChildByTitle(children, title, { kind: "folder" });
  if (existing?.token) {
    pushOperation(operations, {
      op: "ensure_folder",
      action: "reuse",
      parent_token: parentToken,
      name: title,
      folder_token: existing.token,
      dry_run: dryRun,
    });
    return { token: existing.token, created: false, entry: existing };
  }
  if (dryRun) {
    pushOperation(operations, {
      op: "create_folder",
      action: "plan",
      parent_token: parentToken,
      name: title,
      folder_token: null,
      dry_run: true,
    });
    return { token: null, created: true, planned: true };
  }
  const payload = runLarkCli([
    "drive",
    "+create-folder",
    "--folder-token",
    parentToken,
    "--name",
    title,
  ]);
  const token = payload?.data?.folder_token;
  if (!token) {
    throw Object.assign(new Error("create-folder did not return folder_token"), {
      code: "create_folder_failed",
    });
  }
  pushOperation(operations, {
    op: "create_folder",
    action: "created",
    parent_token: parentToken,
    name: title,
    folder_token: token,
    dry_run: false,
  });
  return { token, created: true, url: payload?.data?.url ?? null };
}

export function createDoc(folderToken, contentPath, { dryRun = false, operations = [] } = {}) {
  const absPath = path.resolve(contentPath);
  if (!fs.existsSync(absPath)) {
    throw Object.assign(new Error("Markdown file not found: " + absPath), {
      code: "markdown_missing",
    });
  }
  if (dryRun) {
    pushOperation(operations, {
      op: "create_doc",
      action: "plan",
      parent_token: folderToken,
      content_path: absPath,
      dry_run: true,
    });
    return { token: null, url: null, planned: true };
  }
  const payload = runLarkCli([
    "docs",
    "+create",
    "--parent-token",
    folderToken,
    "--doc-format",
    "markdown",
    "--content",
    larkContentArg(absPath),
  ]);
  const document = payload?.data?.document ?? {};
  const token = document.document_id ?? document.token ?? null;
  if (!token) {
    throw Object.assign(new Error("docs +create did not return document token"), {
      code: "create_doc_failed",
    });
  }
  pushOperation(operations, {
    op: "create_doc",
    action: "created",
    parent_token: folderToken,
    content_path: absPath,
    doc_token: token,
    dry_run: false,
  });
  return { token, url: document.url ?? getDocUrl(token), revision_id: document.revision_id ?? null };
}

export function updateDoc(docToken, contentPath, { dryRun = false, operations = [] } = {}) {
  const absPath = path.resolve(contentPath);
  if (!fs.existsSync(absPath)) {
    throw Object.assign(new Error("Markdown file not found: " + absPath), {
      code: "markdown_missing",
    });
  }
  if (dryRun) {
    pushOperation(operations, {
      op: "update_doc",
      action: "plan",
      doc_token: docToken,
      content_path: absPath,
      dry_run: true,
    });
    return { token: docToken, url: getDocUrl(docToken), planned: true };
  }
  const payload = runLarkCli([
    "docs",
    "+update",
    "--doc",
    docToken,
    "--command",
    "overwrite",
    "--doc-format",
    "markdown",
    "--content",
    larkContentArg(absPath),
  ]);
  const document = payload?.data?.document ?? {};
  pushOperation(operations, {
    op: "update_doc",
    action: "updated",
    doc_token: docToken,
    content_path: absPath,
    dry_run: false,
  });
  return {
    token: docToken,
    url: document.url ?? getDocUrl(docToken),
    revision_id: document.revision_id ?? null,
  };
}

export function getDocUrl(docToken, fileEntry) {
  if (fileEntry?.url) return fileEntry.url;
  if (!docToken) return null;
  return "https://feishu.cn/docx/" + docToken;
}

export function renameDoc(fileToken, newTitle, { dryRun = false, operations = [], type = "docx" } = {}) {
  if (dryRun) {
    pushOperation(operations, {
      op: "rename_doc",
      action: "plan",
      file_token: fileToken,
      new_title: newTitle,
      type,
      dry_run: true,
    });
    return { ok: true, planned: true };
  }
  if (!fileToken) {
    throw Object.assign(new Error("renameDoc requires file_token"), { code: "rename_doc_failed" });
  }
  runLarkCli([
    "drive",
    "files",
    "patch",
    "--params",
    JSON.stringify({ file_token: fileToken, type }),
    "--data",
    JSON.stringify({ new_title: newTitle }),
  ]);
  pushOperation(operations, {
    op: "rename_doc",
    action: "renamed",
    file_token: fileToken,
    new_title: newTitle,
    type,
    dry_run: false,
  });
  return { ok: true };
}

export async function publishDailyReport({
  runDate,
  rootFolderToken = DEFAULT_ROOT_FOLDER_TOKEN,
  markdownPath,
  dryRun = false,
} = {}) {
  const parts = parseRunDateParts(runDate);
  const absMarkdown = path.resolve(markdownPath);
  if (!fs.existsSync(absMarkdown)) {
    throw Object.assign(new Error("Missing daily report markdown: " + absMarkdown), {
      code: "daily_report_missing",
    });
  }

  const operations = [];
  const targetFolderToken = rootFolderToken;

  const children = listFolderChildren(targetFolderToken);
  const existingDoc = findChildByTitle(children, parts.docTitle, { kind: "doc" }) ?? null;
  pushOperation(operations, {
    op: "list_docs",
    action: "inspect",
    folder_token: targetFolderToken,
    matched_doc_token: existingDoc?.token ?? null,
    dry_run: dryRun,
  });

  let created = false;
  let updated = false;
  let docToken = existingDoc?.token ?? null;
  let docUrl = existingDoc?.url ?? getDocUrl(docToken);

  if (dryRun) {
    if (existingDoc?.token) {
      updateDoc(existingDoc.token, absMarkdown, { dryRun, operations });
      if (existingDoc.name !== parts.docTitle) {
        renameDoc(existingDoc.token, parts.docTitle, { dryRun, operations, type: existingDoc.type ?? "docx" });
      }
      updated = true;
    } else {
      createDoc(targetFolderToken, absMarkdown, { dryRun, operations });
      renameDoc(null, parts.docTitle, { dryRun, operations });
      created = true;
    }
  } else if (existingDoc?.token) {
    const updatedDoc = updateDoc(existingDoc.token, absMarkdown, { dryRun, operations });
    docToken = updatedDoc.token;
    docUrl = updatedDoc.url;
    updated = true;
    if (existingDoc.name !== parts.docTitle) {
      renameDoc(docToken, parts.docTitle, { dryRun, operations, type: existingDoc.type ?? "docx" });
    }
  } else {
    const createdDoc = createDoc(targetFolderToken, absMarkdown, { dryRun, operations });
    docToken = createdDoc.token;
    docUrl = createdDoc.url;
    created = true;
    renameDoc(docToken, parts.docTitle, { dryRun, operations });
    const refreshed = listFolderChildren(targetFolderToken);
    const renamed = findChildByTitle(refreshed, parts.docTitle, { kind: "doc" });
    if (renamed?.url) docUrl = renamed.url;
  }

  const publishedAt = new Date().toISOString();
  return {
    run_date: runDate,
    root_folder_token: rootFolderToken,
    document: { title: parts.docTitle, token: docToken, url: docUrl },
    created,
    updated,
    dry_run: dryRun,
    published_at: publishedAt,
  };
}
