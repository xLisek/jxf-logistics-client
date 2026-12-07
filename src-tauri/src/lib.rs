use std::process::Command;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use tauri::Emitter;

const TELEMETRY_URL: &str = "http://127.0.0.1:38471";
const TELEMETRY_EVENT: &str = "telemetry-message";
const CONNECTION_EVENT: &str = "telemetry-stream-status";

#[tauri::command]
fn is_ets2_running() -> bool {
    let mut command = Command::new("tasklist");

    command.args([
        "/FI",
        "IMAGENAME eq eurotrucks2.exe",
        "/FO",
        "CSV",
        "/NH",
    ]);

    // Uruchamia tasklist bez pokazywania okna CMD.
    #[cfg(windows)]
    command.creation_flags(0x08000000);

    let output = command.output();

    match output {
        Ok(result) if result.status.success() => {
            String::from_utf8_lossy(&result.stdout)
                .to_lowercase()
                .contains("eurotrucks2.exe")
        }
        _ => false,
    }
}

#[tauri::command]
async fn get_telemetry_snapshot() -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|e| e.to_string())?;

    let response = client
        .get(format!("{TELEMETRY_URL}/snapshot"))
        .send()
        .await
        .map_err(|_| {
            "Nie można połączyć się z telemetrią ETS2. Sprawdź, czy gra jest uruchomiona i czy wtyczka działa."
                .to_string()
        })?;

    let response = response.error_for_status().map_err(|e| e.to_string())?;

    response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| e.to_string())
}

async fn run_telemetry_stream(app: tauri::AppHandle) {
    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(3))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            eprintln!("Nie udało się utworzyć klienta telemetrii: {error}");
            return;
        }
    };

    loop {
        let response = client
            .get(format!("{TELEMETRY_URL}/stream"))
            .send()
            .await;

        match response {
            Ok(response) if response.status().is_success() => {
                let _ = app.emit(
                    CONNECTION_EVENT,
                    serde_json::json!({ "connected": true }),
                );

                let mut response = response;
                let mut buffer: Vec<u8> = Vec::new();

                loop {
                    match response.chunk().await {
                        Ok(Some(chunk)) => {
                            buffer.extend_from_slice(&chunk);

                            while let Some(newline) =
                                buffer.iter().position(|byte| *byte == b'\n')
                            {
                                let mut line: Vec<u8> =
                                    buffer.drain(..=newline).collect();

                                if line.last() == Some(&b'\n') {
                                    line.pop();
                                }

                                if line.last() == Some(&b'\r') {
                                    line.pop();
                                }

                                if line.starts_with(b"data:") {
                                    let json_bytes = &line[5..];
                                    let json_bytes = if json_bytes.first() == Some(&b' ') {
                                        &json_bytes[1..]
                                    } else {
                                        json_bytes
                                    };

                                    match serde_json::from_slice::<serde_json::Value>(
                                        json_bytes,
                                    ) {
                                        Ok(payload) => {
                                            let _ = app.emit(TELEMETRY_EVENT, payload);
                                        }
                                        Err(error) => {
                                            eprintln!(
                                                "Nie udało się odczytać wiadomości telemetrii: {error}"
                                            );
                                        }
                                    }
                                }
                            }
                        }
                        Ok(None) => break,
                        Err(error) => {
                            eprintln!("Błąd strumienia telemetrii: {error}");
                            break;
                        }
                    }
                }
            }
            Ok(response) => {
                eprintln!(
                    "Serwer telemetrii zwrócił status: {}",
                    response.status()
                );
            }
            Err(error) => {
                eprintln!("Brak połączenia ze strumieniem ETS2: {error}");
            }
        }

        let _ = app.emit(
            CONNECTION_EVENT,
            serde_json::json!({ "connected": false }),
        );

        std::thread::sleep(Duration::from_secs(2));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;

            let app_handle = app.handle().clone();

            tauri::async_runtime::spawn(async move {
                run_telemetry_stream(app_handle).await;
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            is_ets2_running,
            get_telemetry_snapshot
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
