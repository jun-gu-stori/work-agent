import fs from "fs";
import path from "path";
import {
  ensureDocumentTitle,
  publishDailyReport,
} from "./lib/feishu-publisher.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertThrows(fn, code) {
  let thrown = null;
  try {
    fn();
  } catch (err) {
    thrown = err;
  }
  assert(thrown, "expected throw");
  if (code) assert(thrown.code === code, "expected code " + code + ", got " + thrown.code);
  return thrown;
}

function makeMockLark({ filesByList = [] }) {
  let listIndex = 0;
  const titles = new Map();

  const runLarkCli = (args) => {
    const cmd = args[0];
    if (cmd === "drive" && args[1] === "files" && args[2] === "list") {
      const snapshot = filesByList[listIndex] ?? filesByList[filesByList.length - 1] ?? [];
      listIndex += 1;
      const files = snapshot.map((f) => {
        const token = f.token;
        const name = titles.has(token) ? titles.get(token) : f.name;
        return { ...f, name };
      });
      return { data: { files } };
    }
    if (cmd === "drive" && args[1] === "files" && args[2] === "patch") {
      const params = JSON.parse(args[args.indexOf("--params") + 1]);
      const data = JSON.parse(args[args.indexOf("--data") + 1]);
      titles.set(params.file_token, data.new_title);
      return { ok: true };
    }
    if (cmd === "docs" && args[1] === "+create") {
      return {
        data: {
          document: {
            document_id: "doc_new_token",
            url: "https://feishu.cn/docx/doc_new_token",
          },
        },
      };
    }
    if (cmd === "docs" && args[1] === "+update") {
      const docIdx = args.indexOf("--doc");
      const token = args[docIdx + 1];
      return {
        data: {
          document: {
            document_id: token,
            url: "https://feishu.cn/docx/" + token,
          },
        },
      };
    }
    throw new Error("unexpected lark call: " + args.join(" "));
  };

  return { runLarkCli };
}

const expectedTitle = "2026-06-12";
const folderToken = "fld_test";

{
  const { runLarkCli } = makeMockLark({
    filesByList: [
      [{ token: "doc_new_token", name: "Untitled", type: "docx", url: "https://feishu.cn/docx/doc_new_token" }],
      [{ token: "doc_new_token", name: expectedTitle, type: "docx", url: "https://feishu.cn/docx/doc_new_token" }],
    ],
  });
  const operations = [];
  const result = ensureDocumentTitle("doc_new_token", expectedTitle, {
    folderToken,
    operations,
    runLarkCli,
  });
  assert(result.title_verified === true, "case1 verified");
  assert(result.actual_title === expectedTitle, "case1 actual title");
}

const testRunDate = "2099-06-12";
const outRel = path.join("output", testRunDate);
const outDir = path.join(process.cwd(), outRel);
fs.mkdirSync(outDir, { recursive: true });
const mdRel = path.join(outRel, "daily-report.md");
const mdPath = path.join(outDir, "daily-report.md");
fs.writeFileSync(mdPath, "# Daily\n");

try {
  {
    const { runLarkCli } = makeMockLark({
      filesByList: [
        [{ token: "doc_existing", name: expectedTitle, type: "docx" }],
        [{ token: "doc_existing", name: "Untitled", type: "docx" }],
        [{ token: "doc_existing", name: expectedTitle, type: "docx", url: "https://feishu.cn/docx/doc_existing" }],
        [{ token: "doc_existing", name: expectedTitle, type: "docx", url: "https://feishu.cn/docx/doc_existing" }],
      ],
    });
    const report = await publishDailyReport({
      runDate: expectedTitle,
      rootFolderToken: folderToken,
      markdownPath: mdPath,
      runLarkCli,
    });
    assert(report.updated === true, "case2 updated");
    assert(report.title_verified === true, "case2 title_verified");
    assert(report.document.actual_title === expectedTitle, "case2 actual_title");
    assert(report.document.title === expectedTitle, "case2 expected title");
  }

  {
    const { runLarkCli } = makeMockLark({
      filesByList: [
        [{ token: "doc_bad", name: "Untitled", type: "docx" }],
        [{ token: "doc_bad", name: "Untitled", type: "docx" }],
        [{ token: "doc_bad", name: "Untitled", type: "docx" }],
      ],
    });
    const brokenRunLarkCli = (args) => {
      if (args[0] === "drive" && args[1] === "files" && args[2] === "patch") {
        return { ok: true };
      }
      return runLarkCli(args);
    };
    const err = assertThrows(
      () =>
        ensureDocumentTitle("doc_bad", expectedTitle, {
          folderToken,
          runLarkCli: brokenRunLarkCli,
          maxAttempts: 2,
        }),
      "feishu_doc_title_mismatch",
    );
    assert(err.expected_title === expectedTitle, "case3 expected on error");
    assert(err.actual_title === "Untitled", "case3 actual on error");
  }

  {
    const { runLarkCli } = makeMockLark({
      filesByList: [
        [],
        [{ token: "doc_new_token", name: "Untitled", type: "docx" }],
        [{ token: "doc_new_token", name: expectedTitle, type: "docx", url: "https://feishu.cn/docx/doc_new_token" }],
        [{ token: "doc_new_token", name: expectedTitle, type: "docx", url: "https://feishu.cn/docx/doc_new_token" }],
      ],
    });
    const report = await publishDailyReport({
      runDate: expectedTitle,
      rootFolderToken: folderToken,
      markdownPath: mdPath,
      runLarkCli,
    });
    assert(report.created === true, "create path created");
    assert(report.title_verified === true, "create path verified");
    assert(report.document.token === "doc_new_token", "create token");
  }

  console.log("test:feishu-publisher ok");
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
