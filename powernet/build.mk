# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# make package stages dist/powernet and archives it; packaging/haiku/build-hpkg.sh
# turns the staged folder into the .hpkg.
package:
	@$(MAKE) -C powernet/installer make-archive

stage-package:
	@$(MAKE) -C powernet/installer stage-package

package-compare:
	@$(MAKE) -C powernet/installer package-compare

install::
	@$(MAKE) -C powernet/installer install

clean::
	@$(MAKE) -C powernet/installer clean

distclean::
	@$(MAKE) -C powernet/installer distclean
