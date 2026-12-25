function parsePriority(value){
    if(typeof value!=='string'||!/^\d+$/.test(value)||Number(value)>2147483647) throw Error('Priority must be an integer from 0 to 2147483647.');
    return Number(value);
}
function validateAutomaticHost(host){
    if(host.code!=='cloudfam') throw Error('Automatic downloading is currently supported only for Cloudfam.');
}
module.exports={parsePriority,validateAutomaticHost};
