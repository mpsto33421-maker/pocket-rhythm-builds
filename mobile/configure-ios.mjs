// Apply to both a freshly generated Capacitor app and an existing native checkout.
// The SwiftUI window and its embedded Capacitor controller both own system UI.
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const file=new URL('ios/App/App/CapacitorView.swift',import.meta.url);
const marker='// Pocket Rhythm iOS audio policy';
// The 27.1 SDK introduced UIView.reservedRegions. Older Xcodes cannot compile that call.
const sdk=process.platform==='darwin'
  ?execFileSync('xcrun',['--sdk','iphoneos','--show-sdk-version'],{encoding:'utf8'}).trim()
  :'27.1';
const [major,minor]=sdk.split('.').map(Number);
const supportsRegions=major>27||major===27&&minor>=1;
if(!supportsRegions)console.warn('Use Xcode 27.1 or later to enable iPhone Duo camera geometry.');
const geometry=String.raw`    // Reading frames in the web view's coordinates also handles rotation and Split View.
    private var loadObservation: NSKeyValueObservation?
    private var lastGeometry = ""

    private func watchDisplay() {
        loadObservation = webView?.observe(\.isLoading, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async { [weak self] in
                guard let self, self.webView?.isLoading == false else { return }
                self.lastGeometry = ""
                self.sendDisplayGeometry()
            }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        sendDisplayGeometry()
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        sendDisplayGeometry()
    }

    private func sendDisplayGeometry() {
        guard let web = webView, web.window != nil, !web.isLoading else { return }
        let size = web.bounds.size
        guard size.width > 0, size.height > 0 else { return }
        var boxes: [[CGFloat]] = []
        if #available(iOS 27.1, *) {
            for region in web.reservedRegions(kind: .occlusion) {
                let rect = region.frame.intersection(web.bounds)
                if !rect.isNull && !rect.isEmpty {
                    boxes.append([rect.minX, rect.minY, rect.maxX, rect.maxY])
                }
            }
        }
        let geometry: [String: Any] = ["width": size.width, "height": size.height, "boxes": boxes]
        guard let data = try? JSONSerialization.data(withJSONObject: geometry, options: [.sortedKeys]),
              let json = String(data: data, encoding: .utf8), json != lastGeometry else { return }
        lastGeometry = json
        web.evaluateJavaScript("window.pocatDisplay?.(\(json))", completionHandler: nil)
    }`;
const controller=`import AVFAudio
import UIKit
import WebKit

private final class PocketRhythmViewController: CAPBridgeViewController {
    ${supportsRegions?geometry.trim():''}

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        ${supportsRegions?'watchDisplay()':''}
        enableGamePlayback()
        NotificationCenter.default.addObserver(
            self, selector: #selector(enableGamePlayback),
            name: UIApplication.didBecomeActiveNotification, object: nil
        )

        // WebKit runs Web Audio in a separate process. Set the page's audio intent
        // before creating the game's first AudioContext, where the API is available.
        let policy = """
        (() => {
            function enablePlayback() {
                try {
                    const session = navigator.audioSession;
                    if (session && session.type !== 'playback') session.type = 'playback';
                } catch (_) { /* older WebKit uses the app audio session */ }
            }
            enablePlayback();
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden) enablePlayback();
            });
        })();
        """
        let script = WKUserScript(source: policy, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        webView?.configuration.userContentController.addUserScript(script)
    }

    @objc private func enableGamePlayback() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default)
            try session.setActive(true)
        } catch {
            NSLog("PoCAT Rhythm audio session failed: %@", error.localizedDescription)
        }
    }
}`;
const current=readFileSync(file,'utf8');
const base=current.split(marker)[0].trimEnd();
const next=base.replace(/^(\s*)CAPBridgeViewController\(\)\s*$/m,'$1PocketRhythmViewController()');
assert.match(next,/^\s*PocketRhythmViewController\(\)/m,'Unexpected Capacitor iOS view template');
const patched=next+'\n\n'+marker+'\n'+controller+'\n';
if(patched!==current)writeFileSync(file,patched);

// Patch the generated iOS target only. Keep URL handlers and the Android bars intact.
const appFile=new URL('ios/App/App/App.swift',import.meta.url);
const app=readFileSync(appFile,'utf8');
const immersive=app.replace(/^([ \t]*)\.ignoresSafeArea\(\)(?:\r?\n[ \t]*\.(?:statusBarHidden\(true\)|persistentSystemOverlays\(\.hidden\)))*/m,
  '$1.ignoresSafeArea()\n$1.statusBarHidden(true)\n$1.persistentSystemOverlays(.hidden)');
assert.match(immersive,/\.statusBarHidden\(true\)\s+\.persistentSystemOverlays\(\.hidden\)/,'Unexpected SwiftUI window template');
if(app!==immersive)writeFileSync(appFile,immersive);

const infoFile=new URL('ios/App/App/Info.plist',import.meta.url);
const info=readFileSync(infoFile,'utf8');
const startup=info.includes('<key>UIStatusBarHidden</key>')
  ?info.replace(/(<key>UIStatusBarHidden<\/key>\s*)<false\s*\/>/,'$1<true/>')
  :info.replace(/<\/dict>\s*<\/plist>/,'\t<key>UIStatusBarHidden</key>\n\t<true/>\n$&');
assert.match(startup,/<key>UIStatusBarHidden<\/key>\s*<true\s*\/>/,'Cannot set iOS launch status bar');
if(startup!==info)writeFileSync(infoFile,startup);

// Capacitor loads SystemBars when the bridge starts. Its default would show the bars again.
const configFile=new URL('ios/App/App/capacitor.config.json',import.meta.url);
const raw=readFileSync(configFile,'utf8');
const config=JSON.parse(raw);
config.plugins??={};
config.plugins.SystemBars={...config.plugins.SystemBars,hidden:true,animation:'NONE'};
const fullScreen=JSON.stringify(config,null,2)+'\n';
if(fullScreen!==raw)writeFileSync(configFile,fullScreen);
console.log('iOS immersive window, system bars and game playback configured');
