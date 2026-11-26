/**
 * Everything native has to be fingerprinted.
 *
 * `runtimeVersion.policy` is `fingerprint`, and the fingerprint does not read local config
 * plugins or `native/` on its own. A plugin or native module that is not declared in
 * `fingerprint.config.js` can change without changing the fingerprint, which lets an
 * over-the-air update land on a native build that predates it.
 */
import * as fs from 'fs';
import * as path from 'path';

const fingerprintConfig = require('../../../fingerprint.config');

const repositoryRoot = path.join(__dirname, '..', '..', '..');

describe('fingerprint sources', () => {
    it('declares every config plugin and every native iOS module', () => {
        const declared = (fingerprintConfig.extraSources as Array<{ filePath: string }>).map(
            source => source.filePath
        );
        const plugins = fs
            .readdirSync(path.join(repositoryRoot, 'plugins'))
            .filter(name => name.endsWith('.js'))
            .map(name => `plugins/${name}`);
        const nativeModules = fs
            .readdirSync(path.join(repositoryRoot, 'native', 'ios'), { withFileTypes: true })
            .filter(entry => entry.isDirectory())
            .map(entry => `native/ios/${entry.name}`);

        expect(declared).toEqual(expect.arrayContaining([...plugins, ...nativeModules]));
    });
});
