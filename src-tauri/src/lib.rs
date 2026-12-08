// 个人知识系统 · Tauri 2 原生侧（阶段 0）
// 职责：1) 作为 DeepSeek 的流式代理（API 密钥只存在于本机，不受 WebView 跨域限制）
//      2) 读取本地文件、定位数据文件夹
// 说明：本文件在云端沙箱中编写，沙箱无 Rust 工具链，尚未编译；需在装有 Rust 的机器上 `npm run tauri dev` 首次编译。

use futures_util::StreamExt;
use serde::Serialize;
use tauri::{ipc::Channel, Manager};

#[derive(Clone, Serialize)]
struct Delta {
    text: String,
}

/// 调用 DeepSeek（OpenAI 兼容协议），逐段把增量文本通过 Channel 推给前端，返回完整文本。
#[tauri::command]
async fn ask_deepseek(
    api_key: String,
    base_url: String,
    model: String,
    messages: serde_json::Value,
    json: bool,
    on_delta: Channel<Delta>,
) -> Result<String, String> {
    let mut body = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": true,
        "temperature": 0.3,
    });
    if json {
        body["response_format"] = serde_json::json!({ "type": "json_object" });
    }

    let client = reqwest::Client::new();
    let resp = client
        .post(format!("{}/chat/completions", base_url.trim_end_matches('/')))
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败：{e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("DeepSeek 返回 {status}：{text}"));
    }

    let mut full = String::new();
    let mut stream = resp.bytes_stream();
    let mut buf: Vec<u8> = Vec::new();

    // 逐块解析 SSE：事件以空行分隔，每行形如 "data: {...}"
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("读取流失败：{e}"))?;
        buf.extend_from_slice(&chunk);
        while let Some(pos) = buf.windows(2).position(|w| w[0] == b'\n' && w[1] == b'\n') {
            let event = String::from_utf8_lossy(&buf[..pos]).to_string();
            buf.drain(..pos + 2);
            for line in event.lines() {
                let Some(rest) = line.strip_prefix("data:") else { continue };
                let rest = rest.trim();
                if rest == "[DONE]" {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(rest) {
                    if let Some(t) = v["choices"][0]["delta"]["content"].as_str() {
                        if !t.is_empty() {
                            full.push_str(t);
                            let _ = on_delta.send(Delta { text: t.to_string() });
                        }
                    }
                }
            }
        }
    }
    Ok(full)
}

/// 读取本地文件为字节（导入 EPUB / PDF 用）
#[tauri::command]
fn read_file_bytes(path: String) -> Result<Vec<u8>, String> {
    std::fs::read(&path).map_err(|e| format!("读取失败 {path}：{e}"))
}

/// 应用数据文件夹（存放 SQLite、记忆文件、导出）
#[tauri::command]
fn app_data_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位数据目录：{e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败：{e}"))?;
    Ok(dir.to_string_lossy().to_string())
}

/// 把文件写进数据文件夹（数据库名固定为 knowledge.db，不接受路径分隔符）
#[tauri::command]
fn write_app_file(app: tauri::AppHandle, name: String, data: Vec<u8>) -> Result<String, String> {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("非法文件名".into());
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位数据目录：{e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败：{e}"))?;
    let path = dir.join(&name);
    std::fs::write(&path, &data).map_err(|e| format!("写入失败：{e}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// 从数据文件夹读取文件；不存在时返回空数组
#[tauri::command]
fn read_app_file(app: tauri::AppHandle, name: String) -> Result<Vec<u8>, String> {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("非法文件名".into());
    }
    let path = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位数据目录：{e}"))?
        .join(&name);
    Ok(std::fs::read(&path).unwrap_or_default())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            ask_deepseek,
            read_file_bytes,
            app_data_dir,
            write_app_file,
            read_app_file
        ])
        .run(tauri::generate_context!())
        .expect("Tauri 应用启动失败");
}
