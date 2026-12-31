// Apply to both a freshly generated Capacitor app and an existing native checkout.
// Keep the web build identical across platforms. The native iOS view owns audio policy.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const file=new URL('ios/App/App/CapacitorView.swift',import.meta.url);
const marker='// Pocket Rhythm iOS audio policy';
const controller=`import AVFAudio
import UIKit
import WebKit

private final class PocketRhythmViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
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
            NSLog("Pocket Rhythm audio session failed: %@", error.localizedDescription)
        }
    }
}`;
const current=readFileSync(file,'utf8');
const base=current.split(marker)[0].trimEnd();
const next=base.replace(/^(\s*)CAPBridgeViewController\(\)\s*$/m,'$1PocketRhythmViewController()');
assert.match(next,/^\s*PocketRhythmViewController\(\)/m,'Unexpected Capacitor iOS view template');
const patched=next+'\n\n'+marker+'\n'+controller+'\n';
if(patched!==current)writeFileSync(file,patched);
console.log('iOS game audio configured for native and WebKit playback');
