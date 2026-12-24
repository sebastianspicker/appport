import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import {
  demoArtifactFailures,
  expectedClientPolicy,
  expectedDemoPolicy,
} from "./verify-demo-artifact.mjs";

const licenseFile = "apps/web-demo/dist/licenses/atkinson-hyperlegible-OFL.txt";

const clientConfiguration = (csp) =>
  JSON.stringify({ app: { security: { csp } } });

const policyTag = (policy) =>
  `<meta\n  http-equiv="Content-Security-Policy"\n  content="${policy}"\n/>`;

test("accepts an isolated relative demo artifact", (context) => {
  withFixture(context, (root) => {
    assert.deepEqual(demoArtifactFailures(root), []);
  });
});

test("rejects network code, external assets, and weakened CSPs", (context) => {
  withFixture(context, (root) => {
    write(
      root,
      "apps/web-demo/dist/index.html",
      '<meta http-equiv="Content-Security-Policy" content="connect-src \'self\'">' +
        '<body data-demo-build="appport-synthetic-demo"><script src="https://example.test/app.js"></script></body>',
    );
    write(root, "apps/web-demo/dist/app.js", "fetch('/catalog');");
    write(root, "apps/windows-client/src-tauri/tauri.conf.json", "{}");

    const failures = demoArtifactFailures(root);
    assert.ok(failures.some((failure) => failure.includes("Fetch API call")));
    assert.ok(failures.includes("demo CSP differs from the expected policy"));
    assert.ok(
      failures.includes(
        "index.html contains non-relative asset https://example.test/app.js",
      ),
    );
    assert.ok(
      failures.includes(
        "production Tauri CSP differs from the expected policy",
      ),
    );
  });
});

test("reports a missing demo build directory", (context) => {
  withFixture(context, (root) => {
    rmSync(join(root, "apps/web-demo/dist"), { recursive: true });
    assert.deepEqual(demoArtifactFailures(root), [
      "apps/web-demo/dist is missing",
    ]);
  });
});

test("rejects missing entry HTML, source maps, and native snapshot commands", (context) => {
  withFixture(context, (root) => {
    rmSync(join(root, "apps/web-demo/dist/index.html"));
    write(root, "apps/web-demo/dist/app.js.map", "{}");
    write(root, "apps/web-demo/dist/app.js", "invoke('load_catalog');");
    const failures = demoArtifactFailures(root);
    assert.ok(failures.includes("apps/web-demo/dist/index.html is missing"));
    assert.ok(failures.some((failure) => failure.endsWith("is a source map")));
    assert.ok(
      failures.some((failure) =>
        failure.endsWith("contains native command name"),
      ),
    );
  });
});

test("rejects credential fields and storage APIs in compiled form", (context) => {
  withFixture(context, (root) => {
    for (const [source, label] of [
      ["a(`input`,{type:`password`})", "password field"],
      ['a("input",{"type":"password"})', "password field"],
      ["<input type=password>", "password field"],
      ["a(`input`,{name:`access_token`})", "credential-named field"],
      ['a("input",{name:"client-secret"})', "credential-named field"],
      ['a("input",{name:"clientSecretKey"})', "credential-named field"],
      ['a("input",{name:"tokens"})', "credential-named field"],
      ["indexedDB.open(`x`)", "persistent browser API"],
      ["document.cookie=`a=1`", "persistent browser API"],
      ["caches.open(`v`)", "persistent browser API"],
      ["cookieStore.set(`a`,`1`)", "persistent browser API"],
      ["caches.match(`a`)", "persistent browser API"],
      ["document['cookie']=`a=1`", "persistent browser API"],
      ["navigator.storage.getDirectory()", "persistent browser API"],
      ["new RTCPeerConnection({})", "network API"],
    ]) {
      write(root, "apps/web-demo/dist/app.js", source);
      assert.deepEqual(
        demoArtifactFailures(root),
        [`apps/web-demo/dist/app.js contains ${label}`],
        source,
      );
    }
  });
});

test("compares the whole policy of the parsed meta tag", (context) => {
  withFixture(context, (root) => {
    const body =
      '<body data-demo-build="appport-synthetic-demo"><script src="./app.js"></script></body>';
    for (const head of [
      policyTag(
        "default-src *; script-src * 'unsafe-inline'; connect-src 'none' https://collector.test",
      ),
      `<!-- ${policyTag(expectedDemoPolicy)} -->`,
      policyTag("connect-src 'none'"),
      policyTag(expectedDemoPolicy) + policyTag("default-src *"),
      `<template>${policyTag(expectedDemoPolicy)}</template>`,
      `<script>const tag = '${policyTag(expectedDemoPolicy)}';</script>`,
      `<script src="./app.js"></script>${policyTag(expectedDemoPolicy)}`,
      `</head><body>${policyTag(expectedDemoPolicy)}`,
      `<div></div>${policyTag(expectedDemoPolicy)}`,
      `text${policyTag(expectedDemoPolicy)}`,
      `<img src=./a.png>${policyTag(expectedDemoPolicy)}`,
      `<title>${policyTag(expectedDemoPolicy)}</title>`,
      `<style>${policyTag(expectedDemoPolicy)}</style>`,
      policyTag(`default-src *" content="${expectedDemoPolicy}`),
    ]) {
      write(root, "apps/web-demo/dist/index.html", head + body);
      assert.deepEqual(
        demoArtifactFailures(root),
        ["demo CSP differs from the expected policy"],
        head,
      );
    }
  });
});

test("compares the whole policy of the Windows client", (context) => {
  withFixture(context, (root) => {
    const path = "apps/windows-client/src-tauri/tauri.conf.json";
    write(
      root,
      path,
      clientConfiguration("default-src *; connect-src 'none' https://x.test"),
    );
    assert.deepEqual(demoArtifactFailures(root), [
      "production Tauri CSP differs from the expected policy",
    ]);
    const real = readFileSync(join(import.meta.dirname, "..", path), "utf8");
    write(root, path, real);
    assert.deepEqual(demoArtifactFailures(root), []);
  });
});

test("does not take an application name for a credential field", (context) => {
  withFixture(context, (root) => {
    write(
      root,
      "apps/web-demo/dist/app.js",
      'a({name:"Tokenizer"});a({name:"Secretary Pro"})',
    );
    assert.deepEqual(demoArtifactFailures(root), []);
  });
});

test("expects the policy that the demo source declares", () => {
  const source = readFileSync(
    join(import.meta.dirname, "../apps/web-demo/index.html"),
    "utf8",
  );
  assert.ok(source.includes(`content="${expectedDemoPolicy}"`));
});

test("rejects unexpected file types and unquoted or set asset URLs", (context) => {
  withFixture(context, (root) => {
    for (const name of ["sw.mjs", "data.bin", "notes.txt"]) {
      write(root, `apps/web-demo/dist/${name}`, "");
    }
    write(root, "apps/web-demo/dist/B.JS", "fetch(`/x`)");
    const index = `apps/web-demo/dist/index.html`;
    write(
      root,
      index,
      `${policyTag(expectedDemoPolicy)}<body data-demo-build="appport-synthetic-demo"><script src=https://x.test/a.js></script><img srcset="./a.png 1x, https://x.test/b.png 2x"></body>`,
    );
    assert.deepEqual(demoArtifactFailures(root).sort(), [
      "apps/web-demo/dist/B.JS contains Fetch API call",
      "apps/web-demo/dist/data.bin has an unexpected file type",
      "apps/web-demo/dist/notes.txt has an unexpected file type",
      "apps/web-demo/dist/sw.mjs has an unexpected file type",
      "index.html contains non-relative asset https://x.test/a.js",
      "index.html contains non-relative asset https://x.test/b.png",
    ]);
  });
});

test("requires the font license in the build", (context) => {
  withFixture(context, (root) => {
    write(root, licenseFile.replace("atkinson", "other"), "");
    rmSync(join(root, licenseFile));
    assert.deepEqual(demoArtifactFailures(root), [
      "apps/web-demo/dist/licenses/other-hyperlegible-OFL.txt has an unexpected file type",
      `${licenseFile} is missing`,
    ]);
  });
});

test("accepts the published icon, and no other image", (context) => {
  withFixture(context, (root) => {
    const icon = readFileSync(
      join(import.meta.dirname, "../apps/web-demo/public/favicon.svg"),
      "utf8",
    );
    write(root, "apps/web-demo/dist/favicon.svg", icon);
    assert.deepEqual(demoArtifactFailures(root), []);
    write(root, "apps/web-demo/dist/assets/favicon.svg", icon);
    write(root, "apps/web-demo/dist/logo.svg", icon);
    write(root, "apps/web-demo/dist/favicon.png", "");
    assert.deepEqual(demoArtifactFailures(root).sort(), [
      "apps/web-demo/dist/assets/favicon.svg has an unexpected file type",
      "apps/web-demo/dist/favicon.png has an unexpected file type",
      "apps/web-demo/dist/logo.svg has an unexpected file type",
    ]);
  });
});

test("rejects an icon that holds more than plain shapes", (context) => {
  withFixture(context, (root) => {
    const svg = (content, attributes = "") =>
      `<svg xmlns="http://www.w3.org/2000/svg"${attributes}>${content}</svg>`;
    for (const icon of [
      svg("<script>alert(1)</script>"),
      svg("<script/>"),
      svg("", ' onload="alert(1)"'),
      svg('<path d="M0 0" onclick="alert(1)"/>'),
      svg('<a href="https://x.test"><path d="M0 0"/></a>'),
      svg('<use href="#a"/>'),
      svg('<path fill="url(https://x.test/a)"/>'),
      svg('<path style="fill:red"/>'),
      svg("<foreignObject/>"),
      svg("<style>a{}</style>"),
      svg("<!-- note -->"),
      `<?xml-stylesheet href="a.css"?>${svg("")}`,
      `<!DOCTYPE svg [<!ENTITY a "b">]>${svg("")}`,
      svg("text"),
    ]) {
      write(root, "apps/web-demo/dist/favicon.svg", icon);
      assert.deepEqual(
        demoArtifactFailures(root),
        ["apps/web-demo/dist/favicon.svg holds more than plain shapes"],
        icon,
      );
    }
  });
});

test("ships the same license text as the font sources, with both notices", () => {
  const read = (path) =>
    readFileSync(join(import.meta.dirname, "../apps/web-demo", path), "utf8");
  const text = read("public/licenses/atkinson-hyperlegible-OFL.txt");
  for (const copy of [
    "src/fonts/atkinson-hyperlegible-OFL.txt",
    "../windows-client/src/ui/fonts/atkinson-hyperlegible-OFL.txt",
  ]) {
    assert.equal(text, read(copy), copy);
  }
  for (const family of ["Mono", "Next"]) {
    assert.match(
      text,
      new RegExp(`Copyright .* The Atkinson Hyperlegible ${family} Project`),
    );
  }
});

function withFixture(context, callback) {
  const root = mkdtempSync(join(tmpdir(), "appport-artifact-"));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  write(
    root,
    "apps/web-demo/dist/index.html",
    `${policyTag(expectedDemoPolicy)}<body data-demo-build="appport-synthetic-demo"><script src="./app.js"></script></body>`,
  );
  write(root, "apps/web-demo/dist/app.js", "console.log('demo');");
  write(
    root,
    "apps/windows-client/src-tauri/tauri.conf.json",
    clientConfiguration(expectedClientPolicy),
  );
  write(root, licenseFile, "SIL OPEN FONT LICENSE");
  callback(root);
}

function write(root, relativePath, contents) {
  const path = join(root, relativePath);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, contents);
}
