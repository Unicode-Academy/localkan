//! Wire types shared with the server. Mirrors `packages/protocol/src/index.ts`; keep in sync.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// A request from the server.
#[derive(Debug, Deserialize)]
pub struct Request {
    pub kind: String,
    pub id: String,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Clone, Serialize)]
pub struct BridgeError {
    pub code: String,
    pub message: String,
}

impl BridgeError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into() }
    }
}

impl From<anyhow::Error> for BridgeError {
    fn from(e: anyhow::Error) -> Self {
        BridgeError::new("bridge_error", format!("{e:#}"))
    }
}

/// A message to the server.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Outgoing {
    Res {
        id: String,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        result: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<BridgeError>,
    },
    Event { event: String, data: Value },
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WaitingInfo {
    /// "question" or "prompt"
    pub kind: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screen: Option<Vec<String>>,
    /// Shared-browser tab that needs a sign-in (kind = "login").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    /// Page the agent was trying to open (kind = "login").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// When Localkan tells the agent to go on, once its usage limit has reset (kind = "limit"),
    /// RFC 3339.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume_at: Option<String>,
}

/// Partial card update. `Some(None)` serializes as `null` (clear the field);
/// `None` leaves the field untouched.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardStatePatch {
    pub card_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_state: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dispatch_id: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting: Option<Option<WaitingInfo>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<Option<crate::preview::PreviewInfo>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pr: Option<Option<PrInfo>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pr_url: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repos: Option<Vec<CardRepoInfo>>,
    /// Tokens the card's agent used so far, per model.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<crate::usage::CardUsage>,
    /// The card's work reached a GitHub branch (its PR was merged on GitHub): the commits whose
    /// GitHub Actions runs show the deploy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deploy: Option<Vec<DeployTarget>>,
}

impl CardStatePatch {
    pub fn new(card_id: &str) -> Self {
        Self { card_id: card_id.to_string(), ..Default::default() }
    }

    /// Fold `other` into `self` (fields present in `other` win).
    pub fn merge(&mut self, other: &CardStatePatch) {
        macro_rules! take {
            ($f:ident) => {
                if other.$f.is_some() {
                    self.$f = other.$f.clone();
                }
            };
        }
        take!(run_state);
        take!(status);
        take!(branch);
        take!(worktree_path);
        take!(dispatch_id);
        take!(waiting);
        take!(summary);
        take!(error);
        take!(preview);
        take!(pr);
        take!(pr_url);
        take!(repos);
        take!(usage);
        take!(deploy);
    }
}

/// A commit a finished card put on a GitHub branch (merged and pushed, or its PR merged). Its
/// GitHub Actions runs (CI, auto deploy) are what the board follows after the merge.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployTarget {
    /// Repo folder on this machine (where `gh` runs).
    pub repo: String,
    /// Short name shown with each run (the repo folder's name).
    pub label: String,
    pub branch: String,
    pub sha: String,
}

/// `deploy.runs`: the GitHub Actions runs of these commits.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployRuns {
    pub targets: Vec<DeployTarget>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogLine {
    pub seq: i64,
    pub ts: String,
    pub source: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiffFile {
    pub path: String,
    pub status: String,
    pub additions: u64,
    pub deletions: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffResult {
    pub base_ref: String,
    pub files: Vec<DiffFile>,
    pub patch: String,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct OrcaInfo {
    pub reachable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeInfo {
    pub device_name: String,
    pub version: String,
    pub orca: OrcaInfo,
    pub agents: BTreeMap<String, bool>,
    /// Models each installed agent CLI lists (for the model picker).
    pub models: BTreeMap<String, Vec<crate::models::AgentModel>>,
}

// -- request params ----------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRegister {
    pub project_id: String,
    pub repo_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardStart {
    pub card_id: String,
    pub project_id: String,
    pub repo_path: String,
    pub title: String,
    pub prompt: String,
    pub agent: String,
    /// None: the CLI's default model.
    #[serde(default)]
    pub model: Option<String>,
    /// Reasoning effort (low | medium | high | xhigh | max); None: the CLI's default.
    #[serde(default)]
    pub effort: Option<String>,
    /// Start Claude without the MCP servers and plugins of the machine's global setup (they
    /// add tool definitions to every request). None counts as on.
    #[serde(default)]
    pub lean: Option<bool>,
    /// A finished card opened again (round 2, 3…) for this follow-up request: a new worktree
    /// from the card's own work, with `-r<round>` on its branch and folder names.
    #[serde(default)]
    pub reopen: Option<Reopen>,
    pub mode: String,
    #[serde(default)]
    pub attachments: Vec<AttachmentRef>,
    #[serde(default)]
    pub parent: Option<ParentRef>,
    #[serde(default)]
    pub git: GitSettings,
    /// Multi-repo board: git settings per repo name.
    #[serde(default)]
    pub repo_git: std::collections::HashMap<String, GitSettings>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reopen {
    pub round: u32,
    pub request: String,
    /// The card's images that came with this request (the others are from earlier rounds).
    #[serde(default)]
    pub attachment_ids: Vec<String>,
}

impl CardStart {
    /// What tells this run's branches and folders apart from the card's earlier rounds.
    pub fn name_suffix(&self) -> String {
        self.reopen.as_ref().map(|r| format!("-r{}", r.round.max(2))).unwrap_or_default()
    }

    /// The task as the agent reads it: on a reopened card, the earlier task plus the new request
    /// (and the paths of the images sent with it).
    pub fn task_prompt(&self, request_images: &[String]) -> String {
        match &self.reopen {
            None => self.prompt.clone(),
            Some(r) => format!(
                "{}\n\n---\nThis task was finished before (round {} now). Its handoff note is in the project context below, and its changes are already in the code you start from. The reviewer now asks for this follow-up; do it, and keep what was done unless the request changes it:\n\n{}{}",
                self.prompt.trim(),
                r.round.max(2),
                r.request.trim(),
                images_note(request_images)
            ),
        }
    }
}

/// The board's git workflow (see GitSettings in @localkan/protocol).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct GitSettings {
    /// "pr" (GitHub pull requests) or "local" (merge in the project folder).
    pub flow: String,
    pub base_branch: Option<String>,
    pub branch_prefix: String,
    /// "squash" | "merge" | "rebase"
    pub merge_method: String,
    pub auto_draft_pr: bool,
}

impl Default for GitSettings {
    fn default() -> Self {
        Self { flow: "local".into(), base_branch: None, branch_prefix: "feature/".into(), merge_method: "squash".into(), auto_draft_pr: true }
    }
}

impl GitSettings {
    pub fn pr_flow(&self) -> bool {
        self.flow == "pr"
    }

    /// Flows that work against the remote: tasks start from a fresh origin/<base>, on a named branch.
    pub fn from_origin(&self) -> bool {
        self.flow == "pr" || self.flow == "push"
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub remote_url: Option<String>,
    pub github: bool,
    pub current_branch: Option<String>,
    pub default_branch: Option<String>,
    pub remote_branches: Vec<String>,
    pub gh_ready: bool,
    /// The repo has a CI/CD config (GitHub Actions, GitLab CI…).
    pub ci: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrChecks {
    pub total: u32,
    pub passed: u32,
    pub failed: u32,
    pub pending: u32,
    pub failing: Vec<String>,
}

/// A task's GitHub pull request with its CI checks.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrInfo {
    pub number: u64,
    pub url: String,
    /// "open" | "merged" | "closed"
    pub state: String,
    pub draft: bool,
    /// "mergeable" | "conflicting" | "unknown"
    pub mergeable: String,
    pub base: String,
    pub checks: PrChecks,
    pub checked_at: String,
}

impl PrInfo {
    /// Same PR state, ignoring when it was checked.
    pub fn same_as(&self, other: &PrInfo) -> bool {
        PrInfo { checked_at: String::new(), ..self.clone() } == PrInfo { checked_at: String::new(), ..other.clone() }
    }
}

/// The card a new card continues from.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParentRef {
    pub card_id: String,
    pub title: String,
    #[serde(default)]
    pub branch: Option<String>,
    /// A question card: what was asked, and the answer it got (its `answer.md`), which the
    /// new card acts on.
    #[serde(default)]
    pub question: Option<String>,
    #[serde(default)]
    pub answer: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRef {
    pub project_id: String,
    pub repo_path: String,
    #[serde(default)]
    pub content: Option<String>,
}

/// An image attached to a card; downloaded from the server when the card starts.
#[derive(Debug, Clone, Deserialize)]
pub struct AttachmentRef {
    pub id: String,
    pub name: String,
    pub mime: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsPick {
    #[serde(default)]
    pub prompt: Option<String>,
    #[serde(default)]
    pub start_path: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct FsInspect {
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    pub path: String,
    pub exists: bool,
    pub is_git_repo: bool,
    pub is_empty: bool,
    /// Git repos one level down when the folder is not a repo itself (multi-repo board).
    pub child_repos: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardReply {
    pub card_id: String,
    #[serde(default)]
    pub message_id: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub keys: Option<Vec<String>>,
    /// Images sent with the answer or message: copied into the worktree, paths added to it.
    #[serde(default)]
    pub attachments: Vec<AttachmentRef>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardFollowup {
    pub card_id: String,
    pub text: String,
    /// Images sent with the request: copied into the worktree, paths added to the request.
    #[serde(default)]
    pub attachments: Vec<AttachmentRef>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardRef {
    pub card_id: String,
}

/// `usage.read`: measure cards the server names, finished ones included (the agent's
/// records outlive the worktree).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRead {
    pub items: Vec<UsageItem>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageItem {
    pub card_id: String,
    pub agent: String,
    pub worktree_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardLog {
    pub card_id: String,
    #[serde(default)]
    pub after: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardFinish {
    pub card_id: String,
    pub action: String,
    pub commit_message: String,
    #[serde(default)]
    pub git: GitSettings,
    #[serde(default)]
    pub repo_git: std::collections::HashMap<String, GitSettings>,
}

/// One repo of a task on a multi-repo board (see CardRepo in @localkan/protocol).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CardRepoInfo {
    pub name: String,
    pub branch: String,
    pub base: String,
    pub flow: String,
    pub pr: Option<PrInfo>,
    pub shipped: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardPreview {
    pub card_id: String,
    #[serde(default)]
    pub tunnel: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardScreenshot {
    pub card_id: String,
    #[serde(default)]
    pub path: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPreview {
    pub project_id: String,
    #[serde(default)]
    pub repo_path: String,
    #[serde(default)]
    pub tunnel: bool,
    #[serde(default)]
    pub path: Option<String>,
}

/// `browser.action`: remote control of the shared browser (Orca's built-in browser).
/// Not Debug: `type` and `login` carry secrets that must never reach a log.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserReq {
    pub project_id: String,
    #[serde(default)]
    pub repo_path: String,
    pub action: BrowserAction,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum BrowserAction {
    Tabs,
    Open { url: String },
    Shot { page_id: String },
    Goto { page_id: String, url: String },
    Tap { page_id: String, x: f64, y: f64 },
    Type { page_id: String, text: String },
    Key { page_id: String, key: String },
    Scroll { page_id: String, dy: f64 },
    Back { page_id: String },
    Reload { page_id: String },
    Close { page_id: String },
    Login {
        page_id: String,
        #[serde(default)]
        username: Option<String>,
        #[serde(default)]
        password: Option<String>,
        #[serde(default)]
        otp: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTab {
    pub page_id: String,
    pub url: String,
    pub title: String,
    pub active: bool,
    pub worktree_path: Option<String>,
    pub card_id: Option<String>,
    pub main: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserShot {
    pub page_id: String,
    pub data_url: String,
    pub width: f64,
    pub height: f64,
    pub url: String,
    pub title: String,
}

/// "Images from the reviewer for this request…" with one path per line; empty without images.
pub fn images_note(paths: &[String]) -> String {
    if paths.is_empty() {
        return String::new();
    }
    let list: Vec<String> = paths.iter().map(|p| format!("- {p}")).collect();
    format!("\n\nImages from the reviewer for this request (open and look at each before you start; git ignores them):\n{}", list.join("\n"))
}

#[cfg(test)]
mod reopen_tests {
    use super::*;

    #[test]
    fn reopened_card_names_and_task() {
        let mut p: CardStart = serde_json::from_value(serde_json::json!({
            "cardId": "c1", "projectId": "p1", "repoPath": "/r", "title": "Sửa form", "prompt": "Làm form đăng ký.",
            "agent": "claude", "mode": "act"
        }))
        .unwrap();
        assert_eq!(p.name_suffix(), "");
        assert_eq!(p.task_prompt(&[]), "Làm form đăng ký.");
        p = serde_json::from_value(serde_json::json!({
            "cardId": "c1", "projectId": "p1", "repoPath": "/r", "title": "Sửa form", "prompt": "Làm form đăng ký.",
            "agent": "claude", "mode": "act", "reopen": { "round": 2, "request": "Đổi màu nút sang cam." }
        }))
        .unwrap();
        assert_eq!(p.name_suffix(), "-r2");
        let t = p.task_prompt(&[]);
        assert!(t.starts_with("Làm form đăng ký.") && t.contains("round 2") && t.ends_with("Đổi màu nút sang cam."));
        let t = p.task_prompt(&[".localkan/attachments/ab12cd34-nut.png".to_string()]);
        assert!(t.contains("Đổi màu nút sang cam.\n\nImages from the reviewer") && t.ends_with("- .localkan/attachments/ab12cd34-nut.png"));
    }
}
