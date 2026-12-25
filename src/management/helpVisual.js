const ui = require('../ui/terminal');
const groups = [
 ['Daily management', ['stats', 'manual-queue', 'pending | completed | ignored', 'queued | failed | partial | interrupted | downloading | no-host | retry-scheduled', 'topic POST_CODE [--details]', 'info POST_CODE | search TEXT', 'links POST_CODE | files POST_CODE | history POST_CODE', 'progress POST_CODE | attempts POST_CODE']],
 ['Download actions', ['retry POST_CODE', 'retry-failed [confirm] | retry-provider CODE [confirm]', 'ignore POST_CODE REASON | restore POST_CODE', 'complete-manual POST_CODE confirm', 'provider-health | pause-provider CODE | resume-provider CODE', 'unknown-links | dead-links | restore-link LINK_ID | disable-link LINK_ID']],
 ['Catalog and collections', ['websites | feeds | hosts', 'add-website | add-feed', 'collections | unassigned', 'collection-info ID | collection-posts ID', 'create-collection NAME | assign-collection ID POST_CODE ...']],
 ['Other command prefixes', ['npm start (RSS monitor)', 'npm run worker (download worker)', 'npm run all (both services)', 'npm run profile -- list', 'npm run config -- show', 'npm run db:backup:list', 'npm run test:all']]
];
function renderHelp(full) {
 return [ui.heading('command reference'), ui.rule(), 'Management prefix: npm run manage --', ...groups.flatMap(([title,lines])=>['',ui.paint('1;36',title.toUpperCase()),...lines.map(line=>'  '+line)]), '', 'Use --json for machine-readable management output.', 'Complete management reference:', ...String(full).split('\n').map(ui.clean), '', 'See COMMANDS.md for more examples.',ui.rule()].join('\n');
}
module.exports={renderHelp};
