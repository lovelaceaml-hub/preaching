# Third-party notices

## SecLists

The password screening asset is generated from the SecLists common-credentials
source:

- Repository: https://github.com/danielmiessler/SecLists
- Pinned commit: `f0ab72480bfda61feaa9131f6ef2f08a0dea78d6`
- Source path: `Passwords/Common-Credentials/10-million-password-list-top-100000.txt`
- Pinned raw URL: `https://raw.githubusercontent.com/danielmiessler/SecLists/f0ab72480bfda61feaa9131f6ef2f08a0dea78d6/Passwords/Common-Credentials/10-million-password-list-top-100000.txt`
- Raw source SHA-256: `e30e15faecc8db2d3181c3126e3b2c0cd5c187af10a5e4e83babfa157edab188`
- License path: `LICENSE`
- License URL: `https://raw.githubusercontent.com/danielmiessler/SecLists/f0ab72480bfda61feaa9131f6ef2f08a0dea78d6/LICENSE`
- License SHA-256: `3dbdc93d5f8829de0941744841730a09c106d0732e5ae0e98ca1d77be7ded66c`
- License: MIT License, Copyright (c) 2018 Daniel Miessler

The generated `password-blocklist.sha256.bin` file contains only sorted,
domain-separated SHA-256 digests with fixed 32-byte records. It is a generated
screening artifact and is not a copy of the source list.

The raw password corpus is not committed, tracked, or shipped in this
repository. Runtime password screening is offline and does not fetch the
source.
