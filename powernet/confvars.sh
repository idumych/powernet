#! /bin/sh
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# PowerNet: a toolkit-only UXP application (no browser front-end).
MOZ_APP_BASENAME=PowerNet
MOZ_APP_VENDOR=PowerNet
MOZ_APP_NAME=powernet

# The version lives in haiku-app.env (VERSION), as the package's does.
# _topsrcdir is platform/ and MOZ_BUILD_APP ../powernet.
MOZ_APP_VERSION=`. "${_topsrcdir}/${MOZ_BUILD_APP}/../haiku-app.env" && echo "$VERSION"`
MOZ_APP_VERSION_DISPLAY=$MOZ_APP_VERSION

# The same ID as powernet/application.ini (the -app package).
MOZ_APP_ID=powernet@idumych.github.io

# The application data is compiled into the binary (app/application.ini).
MOZ_APP_STATIC_INI=1

MOZ_BRANDING_DIRECTORY=powernet/branding
MOZ_OFFICIAL_BRANDING_DIRECTORY=powernet/branding

MOZ_UPDATER=
MOZ_SERVICES_HEALTHREPORT=

MOZ_CHROME_FILE_FORMAT=omni
