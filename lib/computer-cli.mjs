// VeloAgent — CLI ให้ AI (Claude Code / Antigravity) สั่งควบคุมคอมพิวเตอร์ผ่าน Bash ได้โดยตรงเมื่อเปิดโหมดควบคุมคอมพิวเตอร์
import { captureScreen, listWindows, focusWindow, launchApp, findInstalledApps, mouseMove, mouseClick, mouseScroll, typeText, hotkey } from './computer.js';

const [,, cmd, ...rest] = process.argv;

async function main() {
  switch (cmd) {
    case 'apps':
      console.log(JSON.stringify(findInstalledApps().slice(0, 80), null, 2));
      break;
    case 'screenshot': {
      const r = await captureScreen(rest[0]);
      console.log(JSON.stringify({ ok: true, path: r.path, width: r.width, height: r.height }));
      break;
    }
    case 'windows':
      console.log(JSON.stringify(listWindows(), null, 2));
      break;
    case 'focus':
      console.log(JSON.stringify(focusWindow(rest.join(' '))));
      break;
    case 'launch':
      console.log(JSON.stringify(launchApp(rest[0], rest.slice(1))));
      break;
    case 'move':
      console.log(JSON.stringify(mouseMove(rest[0], rest[1])));
      break;
    case 'click':
      console.log(JSON.stringify(mouseClick(rest[0], rest[1], { button: rest[2] || 'left', double: rest[3] === 'double' })));
      break;
    case 'scroll':
      console.log(JSON.stringify(mouseScroll(rest[0], rest[1], rest[2])));
      break;
    case 'type':
      console.log(JSON.stringify(typeText(rest.join(' '))));
      break;
    case 'hotkey':
      console.log(JSON.stringify(hotkey(rest[0])));
      break;
    default:
      console.log('Usage: node computer-cli.mjs <screenshot [path] | windows | focus <query> | launch <app/url> [args...] | move <x> <y> | click <x> <y> [left|right] [double] | scroll <delta> [x] [y] | type <text> | hotkey <ctrl+s>>');
  }
}

main().catch(e => { console.error(e.message); process.exit(1); });
