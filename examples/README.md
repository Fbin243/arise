# Examples

[arise/](arise/) is a reference layout for YAML configuration and scripts, not a bootable project. Its configuration is schema-validated by registry tests. Copy and adapt only the entries you need into `$ARISE_HOME` (default `~/.arise/`) or your project's `.arise/`, never the arise source tree. Review scripts and runtime instructions before using them.

[packs/](packs/README.md) contains four distributable sample packs with fake-agent scenario tests and separate live-service prerequisites. Start the [daemon](../docs/setup.md#start-the-daemon-and-open-the-dashboard) before using `pack validate` or `pack test`; scripts still execute with daemon privileges.
