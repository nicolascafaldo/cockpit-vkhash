Name:           cockpit-vkhash
Version:        1.0.0
Release:        1%{?dist}
Summary:        Fedora Cockpit plugin for VkHash Bitcoin Wallet, Core Node & Bitaxe Fleet
License:        MIT
URL:            https://github.com/nicolascafaldo/cockpit-vkhash
BuildArch:      noarch

Requires:       cockpit >= 250

%description
Cockpit plugin fork of VkHash providing a local Bitcoin wallet, Bitcoin Core
node & ckpool-solo controller, Bitaxe LAN fleet manager, and solo mining
odds/power calculator directly inside Fedora Cockpit on headless servers.

%install
rm -rf %{buildroot}
install -d -m 0755 %{buildroot}%{_datadir}/cockpit/vkhash
cp -r dist/* %{buildroot}%{_datadir}/cockpit/vkhash/

%files
%{_datadir}/cockpit/vkhash/

%changelog
* Mon Dec 28 2026 Nicolas Cafaldo <nicolascafaldo@users.noreply.github.com> - 1.0.0-1
- Initial Fedora Cockpit plugin release forked from vkhash
