import manifest from '../package.json';

export const VERSION = manifest.version;
export const BUILD_NUMBER = manifest.hubxBuildNumber;
const base = VERSION.split('-')[0];
export const WINDOWS_FILE_VERSION = `${base}.${BUILD_NUMBER}`;
export const displayVersion = (dev: boolean) => dev ? `v${base}-dev (dev)` : `v${VERSION}`;
