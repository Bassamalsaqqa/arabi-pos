import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { current, pushReviewed, verify } from "./verify-ci.mjs";

const branch = "ci/check";
const sha = "a".repeat(40);
const repo = "Bassamalsaqqa/arabi-pos";

function fixture() {
  const run = {
    id: 12, run_attempt: 1, path: ".github/workflows/ci.yml", event: "push",
    head_repository: { full_name: repo }, head_branch: branch, head_sha: sha,
    status: "completed", conclusion: "success",
  };
  const jobs = ["frontend", "backend", "backend-mysql", "e2e"].map((name, i) => ({
    name, id: i + 1, run_id: run.id, run_attempt: 1, head_sha: sha,
    status: "completed", conclusion: "success", runner_id: 42, steps: [{}],
  }));
  const inputs = {
    current: () => ({ sha, branch }),
    get(path) {
      if (path === "git/ref/heads/ci/check") return { object: { sha } };
      if (path === "actions/workflows/ci.yml/runs?branch=ci%2Fcheck&head_sha=" + sha + "&event=push&per_page=1")
        return { workflow_runs: [run] };
      if (path === "actions/runs/12/jobs?filter=latest") return { total_count: jobs.length, jobs };
      if (/^check-runs\/[1-4]$/.test(path))
        return { id: Number(path.at(-1)), head_sha: sha, app: { slug: "github-actions" }, conclusion: "failure",
          output: { annotations_count: 1 } };
      if (/^check-runs\/[1-4]\/annotations\?per_page=100$/.test(path))
        return [{ annotation_level: "failure", message: inputs.denial }];
      throw new Error("Unexpected API request " + path);
    },
    denial: "The job was not started because recent account payments have failed or your spending limit needs to be increased. Please check the 'Billing & plans' section in your settings",
    local: revision => inputs.calls.push(revision),
    calls: [],
    sleep: () => { throw new Error("Unexpected wait"); },
    log: () => {},
  };
  function denied() {
    run.conclusion = "failure";
    for (const job of jobs) Object.assign(job, { conclusion: "failure", runner_id: 0, steps: [] });
  }
  return { run, jobs, inputs, denied };
}

test("GitHub success needs no local prerequisites", async () => {
  const { inputs } = fixture();
  assert.equal(await verify(inputs), "GitHub");
  assert.deepEqual(inputs.calls, []);
});

test("pre-run billing or minutes denial runs one local suite at the pushed SHA", async () => {
  const { denied, inputs } = fixture();
  denied();
  assert.equal(await verify(inputs), "local");
  inputs.denial = "The job was not started because you have exceeded your included minutes for GitHub Actions.";
  assert.equal(await verify(inputs), "local");
  assert.deepEqual(inputs.calls, [sha, sha]);
});

for (const [reason, change] of Object.entries({
  "failed tests alongside a billing denial": ({ jobs }) => Object.assign(jobs[1], { runner_id: 4, steps: [{}] }),
  "unrelated annotation": ({ inputs }) => { inputs.denial = "API rate limit exceeded"; },
  "wrong commit": ({ run }) => { run.head_sha = "b".repeat(40); },
  "wrong workflow": ({ run }) => { run.path = ".github/workflows/deploy.yml"; },
  "fork": ({ run }) => { run.head_repository.full_name = "another/repo"; },
  "wrong branch": ({ run }) => { run.head_branch = "main"; },
  "cancelled": ({ run }) => { run.conclusion = "cancelled"; },
  "missing gate": ({ jobs }) => jobs.pop(),
  "different attempt": ({ jobs }) => { jobs[2].run_attempt = 2; },
  "remote drift": ({ inputs }) => { inputs.current = () => ({ branch, sha: "f".repeat(40) }); },
})) {
  test(reason + " blocks fallback", async () => {
    const context = fixture();
    context.denied();
    change(context);
    await assert.rejects(verify(context.inputs));
    assert.deepEqual(context.inputs.calls, []);
  });
}

test("queueing waits for the bound run and never starts a local suite", async () => {
  const { inputs, run } = fixture();
  run.status = "queued";
  let polls = 0;
  inputs.sleep = () => { polls++; run.status = "completed"; };
  assert.equal(await verify(inputs), "GitHub");
  assert.equal(polls, 1);
  assert.deepEqual(inputs.calls, []);
});

test("a failed fallback or changed branch after local testing cannot pass", async () => {
  const { inputs, denied } = fixture();
  denied();
  inputs.local = () => { throw new Error("Local gate failed"); };
  await assert.rejects(verify(inputs), /Local gate failed/);
  let head = { sha, branch };
  inputs.current = () => head;
  inputs.local = () => { head = { sha, branch: "main" }; };
  await assert.rejects(verify(inputs), /heads/);
});

test("dirty, detached and unrelated checkouts are rejected before consulting GitHub", () => {
  const git = { remote: "https://github.com/" + repo + ".git", branch, "rev-parse": sha, status: "" };
  const head = overrides => current(cmd => ({ ...git, ...overrides })[cmd]);
  assert.deepEqual(head({}), { sha, branch });
  for (const overrides of [{ status: " M package.json" }, { status: "?? file" }, { branch: "" },
    { branch: "topic" }, { remote: "https://github.com/other/arabi-pos" }]) {
    assert.throws(() => head(overrides), /clean, trusted/);
  }
});

test("timeouts measured in minutes are not minutes quota denials", async () => {
  const { inputs, denied } = fixture();
  denied();
  inputs.denial = "The job was not started because it exceeded the maximum queue time of 60 minutes.";
  await assert.rejects(verify(inputs), /did not pass/);
  assert.deepEqual(inputs.calls, []);
});

test("a newer GitHub attempt during fallback invalidates the local verdict", async () => {
  const { inputs, run, denied } = fixture();
  denied();
  const get = inputs.get;
  inputs.get = path => structuredClone(get(path));
  inputs.local = () => { run.run_attempt++; };
  await assert.rejects(verify(inputs), /attempt/);
});

test("a new attempt or changed identity invalidates a hosted success", async () => {
  for (const change of [{ run_attempt: 2 }, { status: "queued" }, { conclusion: "failure" },
    { id: 14 }, { head_sha: "b".repeat(40) }, { event: "pull_request" }]) {
    const { inputs, run } = fixture();
    const get = inputs.get;
    inputs.get = path => {
      const data = structuredClone(get(path));
      if (path.includes("/jobs?")) Object.assign(run, change);
      return data;
    };
    await assert.rejects(verify(inputs), /attempt/);
    assert.deepEqual(inputs.calls, []);
  }
});

test("mixed or incomplete annotations cannot excuse a failure", async () => {
  for (const count of [2, 3, 101]) {
    const { inputs, denied } = fixture();
    denied();
    const get = inputs.get;
    inputs.get = path => {
      const data = get(path);
      if (data.output) data.output.annotations_count = count;
      if (Array.isArray(data) && count === 2) data.push({ annotation_level: "failure", message: "Unrelated error" });
      return data;
    };
    await assert.rejects(verify(inputs), /did not pass/);
    assert.deepEqual(inputs.calls, []);
  }
});

test("opt-in push sends one reviewed ci/** ref and watches that exact SHA", async () => {
  const { inputs } = fixture();
  const pushes = [];
  const git = (...args) => args[0] === "remote" ? "https://github.com/" + repo : pushes.push(args);
  inputs.push = (revision, name) => pushReviewed(revision, name, git);
  await assert.rejects(verify(inputs, ["--push", "b".repeat(40)]), /reviewed SHA/);
  assert.throws(() => pushReviewed(sha, "main", git), /ci\//);
  assert.throws(() => pushReviewed(sha, branch, () => "https://github.com/" + repo + "\nhttps://other.invalid"), /destination/);
  assert.equal(await verify(inputs, ["--push", sha]), "GitHub");
  assert.deepEqual(pushes, [["push", "--no-follow-tags", "--recurse-submodules=no", "origin", sha + ":refs/heads/" + branch]]);
});

test("local-only checks require the reviewed SHA and leave GitHub unverified", async () => {
  const { inputs } = fixture();
  inputs.get = () => assert.fail("No GitHub access expected");
  await assert.rejects(verify(inputs, ["--local"]), /reviewed SHA/);
  assert.match(await verify(inputs, ["--local", sha]), /GitHub verdict unverified/);
  assert.deepEqual(inputs.calls, [sha]);
});

test("a billing denial on a rerun cannot hide a failed first attempt", async () => {
  const { inputs, jobs, run, denied } = fixture();
  run.conclusion = "failure";
  jobs[0].conclusion = "failure";
  await assert.rejects(verify(inputs), /did not pass/);

  denied();
  run.run_attempt = 2;
  for (const job of jobs) job.run_attempt = 2;
  await assert.rejects(verify(inputs), /did not pass/);
  assert.deepEqual(inputs.calls, []);
});

test("verify:ci accepts no extra arguments and cannot be turned into a push or local-only command", async () => {
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const mode = scripts["verify:ci"].split(" ").slice(2);
  const { inputs } = fixture();
  inputs.push = () => assert.fail("Unexpected push");
  assert.equal(await verify(inputs, mode), "GitHub");
  for (const args of [["--push", sha], ["--local", sha], [sha], ["--watch"]])
    await assert.rejects(verify(inputs, [...mode, ...args]), /no arguments/);
  assert.deepEqual(inputs.calls, []);
});

test("a complete green hosted rerun remains a GitHub result", async () => {
  const { inputs, run, jobs } = fixture();
  run.run_attempt = 2;
  for (const job of jobs) job.run_attempt = 2;
  assert.equal(await verify(inputs), "GitHub");
  assert.deepEqual(inputs.calls, []);
});
