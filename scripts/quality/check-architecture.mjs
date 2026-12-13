import { scanArchitecture } from './architecture-lib.mjs';
import { exitFor, finishCheck, isMain, parseArgs, root } from './check-common.mjs';

const HELP = `用法：node scripts/quality/check-architecture.mjs [--update-baseline]

检查工作区包边界、未声明依赖、跨应用导入、相对源码逃逸、模块环和工作区包依赖环。
该检查始终扫描全部应用与包；--update-baseline 会重写架构基线。`;

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  const { findings, files } = scanArchitecture(root);
  const result = finishCheck({
    name: 'architecture',
    label: '架构边界',
    findings,
    updateBaseline: options.updateBaseline,
    checked: files.length,
    mode: '全量',
  });
  exitFor(result);
}

if (isMain(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`架构检查失败：${error.message}`);
    process.exitCode = 1;
  }
}
