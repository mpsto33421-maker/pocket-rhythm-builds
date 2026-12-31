#!/bin/bash
# Run after the device artifact is sealed. Only this temporary simulator build
# contains the test page, generated silence and the result message handler.
set -euo pipefail
app=mobile/ios/App/App
udid=$(xcrun simctl list devices available --json | python3 -c '
import json,sys
runtimes=json.load(sys.stdin)["devices"]
for runtime in sorted(runtimes, reverse=True):
    for device in runtimes[runtime]:
        if "iOS-" in runtime and device["name"].startswith("iPhone"):
            print(device["udid"])
            print(runtime,device["name"],file=sys.stderr)
            sys.exit(0)
sys.exit("No iPhone simulator available")
')
xcrun simctl boot "$udid"
cp mobile/audio-loader.js "$app/public/"
cp mobile/audio-probe.html "$app/public/index.html"
python3 - "$app" <<'PY'
import pathlib, sys, wave
app = pathlib.Path(sys.argv[1])
audio = app / "public" / "audio"
audio.mkdir(exist_ok=True)
# One silent MPEG-1 Layer III frame, 48 kHz stereo at 64 kbps.
frame = bytes.fromhex("fffb5464000ff00000690000000800000d20000001000001a400000020000034800000044c414d45342e30").ljust(192,b"\x55")
(audio / "test.mp3").write_bytes(frame * 2000)
with wave.open(str(audio / "test.wav"), "wb") as wav:
    wav.setparams((1, 2, 44100, 0, "NONE", ""))
    wav.writeframes(bytes(44100))
view = app / "CapacitorView.swift"
code = view.read_text()
assert code.count("super.capacitorDidLoad()") == 1
view.write_text(code.replace("super.capacitorDidLoad()", """super.capacitorDidLoad()
        webView?.configuration.userContentController.add(AudioProbe(), name: "probe")""") + """
private final class AudioProbe: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let result = message.body as? String else { return }
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? result.write(to: dir.appendingPathComponent("probe.json"), atomically: true, encoding: .utf8)
    }
}
""")
PY
xcodebuild -quiet -project mobile/ios/App/App.xcodeproj -scheme App -configuration Release \
  -sdk iphonesimulator -destination "platform=iOS Simulator,id=$udid" \
  -derivedDataPath "$RUNNER_TEMP/ios-sim" ONLY_ACTIVE_ARCH=YES build
xcrun simctl bootstatus "$udid"
xcrun simctl install "$udid" "$RUNNER_TEMP/ios-sim/Build/Products/Release-iphonesimulator/App.app"
xcrun simctl launch "$udid" com.pocketrhythm.game
result="$(xcrun simctl get_app_container "$udid" com.pocketrhythm.game data)/Documents/probe.json"
for attempt in {1..60}; do
  if [[ -s "$result" ]]; then
    python3 - "$result" <<'PY'
import json,sys
data=json.load(open(sys.argv[1]))
print(data)
assert data.get('protocol')=='capacitor:' and data.get('ok'), data
PY
    exit 0
  fi
  sleep 1
done
echo "Simulator did not report audio results" >&2
exit 1
