/**
 * What `pod install` downloads is kept out of the fingerprint, so the podspec has to keep
 * carrying the signal.
 *
 * QuickCrypto's podspec unzips a prebuilt static OpenSSL into its own `ios/` while the pods
 * install. On EAS that happens before the runtime version is calculated; on a local machine
 * it does not happen at all, so the fingerprints disagree and the build is rejected before
 * it starts. `fingerprint.config.js` ignores those bytes to make the two agree — which is
 * only honest while the podspec pins the version and its checksum, because the podspec is
 * fingerprinted and the unpacked bytes are not. If a pin ever goes, the exclusion starts
 * hiding a real native change, and this test says so before a build does.
 */
import * as fs from 'fs';
import * as path from 'path';

const fingerprintConfig = require('../../../fingerprint.config');

const repositoryRoot = path.join(__dirname, '..', '..', '..');
const packageDirectory = 'node_modules/react-native-quick-crypto';
const downloadDirectory = `${packageDirectory}/ios/`;

describe('fingerprint ignore paths', () => {
    const ignored = (fingerprintConfig.ignorePaths ?? []) as string[];

    it('only ignores what the pods download into a package', () => {
        expect(ignored.length).toBeGreaterThan(0);
        for (const ignoredPath of ignored) {
            expect(ignoredPath.startsWith(downloadDirectory)).toBe(true);
        }
    });

    it('keeps a podspec that pins every download by checksum', () => {
        const podspec = fs.readFileSync(
            path.join(repositoryRoot, packageDirectory, 'QuickCrypto.podspec'),
            'utf8'
        );
        const checksums = podspec.match(/_sha256\s*=\s*"([0-9a-f]{64})"/g) ?? [];

        expect(checksums.length).toBeGreaterThan(0);
        expect(podspec).toMatch(/openssl_version\s*=\s*"\d+\.\d+\.\d+"/);
    });
});
