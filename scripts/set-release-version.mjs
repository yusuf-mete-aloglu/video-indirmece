import { readFileSync, writeFileSync } from "node:fs";

const releaseVersion = (process.env.RELEASE_VERSION ?? "").replace(/^v/, "");
if (!/^\d+\.\d+\.\d+$/.test(releaseVersion)) {
  throw new Error("RELEASE_VERSION must use the 0.1.0 format.");
}

const packageJsonPath = "package.json";
const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
packageJson.version = releaseVersion;
writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);

const tauriConfigPath = "src-tauri/tauri.conf.json";
const tauriConfig = JSON.parse(readFileSync(tauriConfigPath, "utf8"));
tauriConfig.version = releaseVersion;
writeFileSync(tauriConfigPath, `${JSON.stringify(tauriConfig, null, 2)}\n`);

const cargoPath = "src-tauri/Cargo.toml";
const cargoManifest = readFileSync(cargoPath, "utf8");
const updatedManifest = cargoManifest.replace(/^(version\s*=\s*")[^"]+("\s*)$/m, (_match, prefix, suffix) => `${prefix}${releaseVersion}${suffix}`);
if (updatedManifest === cargoManifest) throw new Error("Cargo.toml package version could not be updated.");
writeFileSync(cargoPath, updatedManifest);
