import type { SiteEnvironment } from './site-address.mjs';

export declare const BUILD_ENVIRONMENT_FILE: string;

/** Records in `dir` the environment its build was made for; throws on an unknown one. */
export declare function writeBuildEnvironment(dir: string, environment: SiteEnvironment): void;

/** The environment the build in `dir` was made for; throws, naming `label`, if it has no valid record. */
export declare function readBuildEnvironment(dir: string, label: string): SiteEnvironment;
