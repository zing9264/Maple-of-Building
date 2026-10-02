//! 可攜版的自動更新：查 GitHub 最新版 → 下載新的 exe → 驗簽章 → 原地換掉自己 → 重開。
//!
//! 為什麼自己寫：Tauri 官方的更新外掛在 Windows 上是「下載安裝檔來跑」，只支援安裝版。
//! 我們發的是可攜版（一個 exe、存檔放旁邊），要的是**原地換 exe**，存檔完全不動。
//!
//! Windows 不准覆蓋正在執行的 exe，但准許改名，所以流程是：
//!   正在跑的 exe 改名成 .old → 新檔改成正式檔名 → 重開 → 新版啟動時刪掉 .old
//!
//! 這支程式會執行從網路抓下來的東西，所以有兩道硬性檢查，缺一不可：
//!   1. 下載網址必須是我們自己 repo 的 Release —— 網址由這裡向 GitHub 查出來，
//!      不收前端傳進來的網址。
//!   2. 檔案必須通過簽章驗證。公鑰寫死在下面；私鑰只在發布者的機器上，不進版控。
//!      簽不過就不換檔，原本的 exe 一個位元都不動。

use std::io::Read;
use std::path::{Path, PathBuf};

const REPO: &str = "zing9264/Maple-of-Building";
const EXE_ASSET: &str = "MapleOfBuilding.exe";
const SIG_ASSET: &str = "MapleOfBuilding.exe.sig";

/// 發布用的 minisign 公鑰（`tauri signer generate` 產生的那一把，key id F9C6DFF7A14026E6）。
/// 換鑰＝舊版再也認不得新版的簽章，等於所有人都得手動重新下載一次，不要輕易換。
const PUBLIC_KEY: &str = "RWTmJkCh99/G+aaocD2Y/JHlwTn9zfYR+CGm+JHvHXlmJy2As4efsjhk";

/// exe 再大也不會到這裡（現在約 4 MB）；超過就當成下載到別的東西了
const MAX_EXE_BYTES: u64 = 200 * 1024 * 1024;

#[derive(serde::Serialize)]
pub struct UpdateInfo {
    current: String,
    latest: String,
    /// 最新版比現在這版新
    newer: bool,
    /// Release 的說明文字
    notes: String,
    published_at: String,
    /// Release 頁；不能自動更新時給人手動下載用
    page_url: String,
    /// 這一版有沒有附可以自動更新的檔案（exe 與簽章）
    has_asset: bool,
    /// exe 所在的資料夾寫不寫得進去。寫不進去就換不了檔，只能手動下載
    writable: bool,
}

#[derive(serde::Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

#[derive(serde::Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    html_url: String,
    #[serde(default)]
    assets: Vec<Asset>,
}

/// 「v0.2.1」「0.2.1」→ [0, 2, 1]。認不得的段當 0，所以亂寫的 tag 不會被當成新版。
fn parse_version(text: &str) -> Vec<u64> {
    text.trim()
        .trim_start_matches(['v', 'V'])
        .split(['.', '-', '+'])
        .take(3)
        .map(|part| part.parse::<u64>().unwrap_or(0))
        .collect()
}

fn is_newer(latest: &str, current: &str) -> bool {
    let mut a = parse_version(latest);
    let mut b = parse_version(current);
    a.resize(3, 0);
    b.resize(3, 0);
    a > b
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(15))
        .timeout_read(std::time::Duration::from_secs(60))
        // GitHub API 沒帶 User-Agent 會直接回 403
        .user_agent(concat!("MapleOfBuilding/", env!("CARGO_PKG_VERSION")))
        .build()
}

fn fetch_latest() -> Result<Release, String> {
    let url = format!("https://api.github.com/repos/{REPO}/releases/latest");
    let response = agent()
        .get(&url)
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|error| {
            format!("查不到最新版（{error}）。可能是沒有網路，或是查太多次被 GitHub 暫時擋住。")
        })?;
    response
        .into_json::<Release>()
        .map_err(|error| format!("GitHub 回來的版本資料看不懂：{error}"))
}

/// 只收我們自己 repo 的 Release 下載網址
fn asset_url(release: &Release, name: &str) -> Option<String> {
    let prefix = format!("https://github.com/{REPO}/releases/download/");
    release
        .assets
        .iter()
        .find(|asset| asset.name == name)
        .map(|asset| asset.browser_download_url.clone())
        .filter(|url| url.starts_with(&prefix))
}

fn exe_path() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|error| format!("找不到自己的執行檔：{error}"))
}

fn dir_writable(dir: &Path) -> bool {
    let probe = dir.join(".maplebuilding-write-test");
    match std::fs::write(&probe, b"") {
        Ok(()) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn check() -> Result<UpdateInfo, String> {
    let release = fetch_latest()?;
    let current = env!("CARGO_PKG_VERSION").to_string();
    let writable = exe_path()
        .ok()
        .and_then(|path| path.parent().map(dir_writable))
        .unwrap_or(false);
    Ok(UpdateInfo {
        newer: is_newer(&release.tag_name, &current),
        has_asset: asset_url(&release, EXE_ASSET).is_some()
            && asset_url(&release, SIG_ASSET).is_some(),
        latest: release.tag_name.trim_start_matches(['v', 'V']).to_string(),
        notes: release.body.clone().unwrap_or_default(),
        published_at: release.published_at.clone().unwrap_or_default(),
        page_url: release.html_url.clone(),
        current,
        writable,
    })
}

fn download(url: &str, limit: u64) -> Result<Vec<u8>, String> {
    let response = agent()
        .get(url)
        .call()
        .map_err(|error| format!("下載失敗：{error}"))?;
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("下載到一半斷了：{error}"))?;
    if bytes.len() as u64 > limit {
        return Err("下載的檔案大得不合理，已中止。".into());
    }
    Ok(bytes)
}

/// 簽章檔是 `tauri signer sign` 的輸出：minisign 簽章文字再包一層 base64
fn verify(bytes: &[u8], signature_file: &[u8]) -> Result<(), String> {
    use base64::Engine;

    let text = std::str::from_utf8(signature_file)
        .map_err(|_| "簽章檔不是文字。".to_string())?
        .trim();
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(text)
        .map_err(|_| "簽章檔格式不對。".to_string())?;
    let decoded = String::from_utf8(decoded).map_err(|_| "簽章檔格式不對。".to_string())?;
    let signature = minisign_verify::Signature::decode(&decoded)
        .map_err(|error| format!("簽章檔格式不對：{error}"))?;
    let key = minisign_verify::PublicKey::from_base64(PUBLIC_KEY)
        .map_err(|error| format!("內建公鑰壞了：{error}"))?;
    key.verify(bytes, &signature, true)
        .map_err(|_| "簽章驗證失敗 —— 這個檔案不是我們發布的，已經丟掉，沒有更新。".to_string())
}

fn old_path(exe: &Path) -> PathBuf {
    let mut name = exe.file_name().unwrap_or_default().to_os_string();
    name.push(".old");
    exe.with_file_name(name)
}

/// 換檔。任何一步失敗都要把原本的 exe 留在原位 —— 寧可沒更新，不能留下一個開不起來的資料夾。
fn swap(exe: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = exe
        .parent()
        .ok_or_else(|| "找不到執行檔所在的資料夾。".to_string())?;
    let staged = dir.join("MapleOfBuilding.update.tmp");
    let old = old_path(exe);

    std::fs::write(&staged, bytes).map_err(|error| {
        format!("這個資料夾寫不進去（{error}）。把整個資料夾搬到桌面或文件夾再試，或手動下載新版。")
    })?;

    // 上一次更新留下的 .old 還在的話先清掉，不然改名會撞名
    let _ = std::fs::remove_file(&old);

    if let Err(error) = std::fs::rename(exe, &old) {
        let _ = std::fs::remove_file(&staged);
        return Err(format!(
            "沒辦法把舊版移開（{error}）。可能被防毒軟體擋住了。"
        ));
    }
    if let Err(error) = std::fs::rename(&staged, exe) {
        // 還原：把舊版放回去
        let _ = std::fs::rename(&old, exe);
        let _ = std::fs::remove_file(&staged);
        return Err(format!("沒辦法放上新版（{error}），已還原成原本的版本。"));
    }
    Ok(())
}

fn apply() -> Result<String, String> {
    if cfg!(debug_assertions) {
        return Err("開發版不自動更新（會把 target 底下的 exe 換掉）。".into());
    }
    let release = fetch_latest()?;
    if !is_newer(&release.tag_name, env!("CARGO_PKG_VERSION")) {
        return Err("已經是最新版了。".into());
    }
    let exe_url = asset_url(&release, EXE_ASSET)
        .ok_or_else(|| "這一版沒有附自動更新用的檔案，請到下載頁手動下載。".to_string())?;
    let sig_url = asset_url(&release, SIG_ASSET)
        .ok_or_else(|| "這一版沒有附簽章，不能自動更新，請到下載頁手動下載。".to_string())?;

    let signature = download(&sig_url, 64 * 1024)?;
    let bytes = download(&exe_url, MAX_EXE_BYTES)?;
    verify(&bytes, &signature)?;
    swap(&exe_path()?, &bytes)?;
    Ok(release.tag_name.trim_start_matches(['v', 'V']).to_string())
}

/// 查最新版。不會改動任何東西。
#[tauri::command]
pub async fn check_update() -> Result<UpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(check)
        .await
        .map_err(|error| format!("檢查更新時出錯：{error}"))?
}

/// 下載、驗證、換檔。成功回傳新版號；之後要呼叫 restart_app 才會真的跑新版。
#[tauri::command]
pub async fn apply_update() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(apply)
        .await
        .map_err(|error| format!("更新時出錯：{error}"))?
}

#[tauri::command]
pub fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

/// 啟動時清掉上一版留下的 .old。
///
/// 新版剛起來的那一瞬間，舊版可能還沒完全結束、檔案還被鎖著，所以在背景多試幾次。
pub fn cleanup_old() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let old = old_path(&exe);
    if !old.exists() {
        return;
    }
    std::thread::spawn(move || {
        for _ in 0..20 {
            if std::fs::remove_file(&old).is_ok() || !old.exists() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_compare() {
        assert!(is_newer("v0.2.1", "0.2.0"));
        assert!(is_newer("0.10.0", "0.9.9"));
        assert!(is_newer("v1.0.0", "0.99.99"));
        assert!(!is_newer("v0.2.0", "0.2.0"));
        assert!(!is_newer("v0.1.9", "0.2.0"));
        // 亂寫的 tag 不能被當成新版
        assert!(!is_newer("nightly", "0.2.0"));
        assert!(!is_newer("", "0.2.0"));
    }

    #[test]
    fn only_our_release_urls() {
        let release = Release {
            tag_name: "v9.9.9".into(),
            body: None,
            published_at: None,
            html_url: String::new(),
            assets: vec![
                Asset {
                    name: EXE_ASSET.into(),
                    browser_download_url: "https://evil.example/MapleOfBuilding.exe".into(),
                },
                Asset {
                    name: SIG_ASSET.into(),
                    browser_download_url: format!(
                        "https://github.com/{REPO}/releases/download/v9.9.9/{SIG_ASSET}"
                    ),
                },
            ],
        };
        assert!(asset_url(&release, EXE_ASSET).is_none());
        assert!(asset_url(&release, SIG_ASSET).is_some());
    }

    #[test]
    fn bad_signature_is_rejected() {
        assert!(verify(b"anything", b"not base64 !!").is_err());
        assert!(verify(b"anything", b"aGVsbG8=").is_err());
    }

    #[test]
    fn swap_replaces_and_keeps_old() {
        let dir = std::env::temp_dir().join(format!("mob-swap-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("App.exe");
        std::fs::write(&exe, b"old").unwrap();
        std::fs::write(dir.join("mapledata.json"), b"save").unwrap();

        swap(&exe, b"new").unwrap();

        assert_eq!(std::fs::read(&exe).unwrap(), b"new");
        assert_eq!(std::fs::read(old_path(&exe)).unwrap(), b"old");
        // 存檔一個位元都不能動
        assert_eq!(std::fs::read(dir.join("mapledata.json")).unwrap(), b"save");
        assert!(!dir.join("MapleOfBuilding.update.tmp").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod release_signature {
    /// 用真的發布私鑰簽一個檔，確認內建公鑰驗得過 —— 公鑰貼錯的話，發出去的每一版都更新不了。
    /// 需要私鑰，所以平常不跑：
    ///   MOB_VERIFY_FILE=<檔案> MOB_VERIFY_SIG=<檔案.sig> cargo test --lib -- --ignored
    #[test]
    #[ignore]
    fn real_signature_passes() {
        let file = std::env::var("MOB_VERIFY_FILE").expect("MOB_VERIFY_FILE");
        let sig = std::env::var("MOB_VERIFY_SIG").expect("MOB_VERIFY_SIG");
        let bytes = std::fs::read(file).unwrap();
        let signature = std::fs::read(sig).unwrap();
        super::verify(&bytes, &signature).unwrap();
        // 內容被動過一個位元就要驗不過
        let mut tampered = bytes.clone();
        tampered[0] ^= 1;
        assert!(super::verify(&tampered, &signature).is_err());
    }
}

#[cfg(test)]
mod network {
    /// 真的去問 GitHub（要網路，平常不跑）：cargo test --lib live_check -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_check() {
        let info = super::check().unwrap();
        println!(
            "current={} latest={} newer={} has_asset={} writable={} notes={}字",
            info.current,
            info.latest,
            info.newer,
            info.has_asset,
            info.writable,
            info.notes.chars().count()
        );
        assert!(!info.latest.is_empty());
    }
}
