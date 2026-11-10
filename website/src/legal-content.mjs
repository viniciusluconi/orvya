import {readFileSync} from 'node:fs';

// Preserve the application's legal source and formal contacts without changes.
export function websiteLegalSource(name){
 return readFileSync(new URL(`../../web/src/pages/public/legal/${name}.md`,import.meta.url),'utf8');
}
