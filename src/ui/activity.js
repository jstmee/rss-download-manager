const { activeProfile } = require('./profileLabel');
const { clean } = require('./terminal');

function activityLine(scope, message, { now = new Date(), color = false, level = 'info' } = {}) {
    const label = `[${now.toISOString().slice(11,19)} UTC] [${clean(scope)}] [${level.toUpperCase()}]`;
    const code = level === 'error' ? '31' : level === 'success' ? '32' : level === 'warn' ? '33' : '36';
    return `${color ? `\x1b[${code}m${label}\x1b[0m` : label} ${clean(message)}`;
}
function activity(scope, message, level = 'info') {
    const output = level === 'error' ? process.stderr : process.stdout;
    const color = Boolean(output.isTTY && !process.env.NO_COLOR);
    const line = activityLine(scope, message, { color, level });
    if (level === 'error') console.error(line); else console.log(line);
}
function banner(scope, fields) {
    const title = `RSS DOWNLOAD MANAGER / ${clean(scope).toUpperCase()}`;
    console.log(`\n${title}\n${'-'.repeat(title.length)}`);
    for (const [label, value] of Object.entries({ "Active profile": activeProfile(), ...fields })) console.log(`${clean(label).padEnd(22)} : ${clean(value)}`);
    console.log('-'.repeat(title.length));
}
module.exports = { activityLine, activity, banner };
