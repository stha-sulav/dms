#!/bin/bash
set -euo pipefail

export PATH=/usr/sbin:/usr/bin:/sbin:/bin

# Stop before trusting any deployment payload, including on an upgrade from
# an older drop-in. EB owns the next start.
status=$(/usr/bin/systemctl show --property=ActiveState --value web.service)
if [[ "$status" != inactive ]]; then
    /usr/bin/systemctl stop web.service
fi

# EB must already have protected the hook it used to reach this point.
# Validate each parent before inspecting the next pathname.
trusted() {
    local path=$1 kind=$2 owner group mode links
    [[ ! -L "$path" ]]
    if [[ "$kind" == directory ]]; then [[ -d "$path" ]]; else [[ -f "$path" ]]; fi
    read -r owner group mode links < <(stat -c '%u %g %a %h' -- "$path")
    [[ "$owner:$group" == 0:0 ]]
    (( (8#$mode & 0022) == 0 ))
    [[ "$kind" == directory || "$links" == 1 ]]
}

release=$(pwd -P)
remaining=${release#/}
parent=/
trusted "$parent" directory
while [[ -n "$remaining" ]]; do
    parent="${parent%/}/${remaining%%/*}"
    trusted "$parent" directory
    if [[ "$remaining" != */* ]]; then break; fi
    remaining=${remaining#*/}
done
trusted "$release/.platform" directory
trusted "$release/.platform/aws-isolation" directory
installer="$release/.platform/aws-isolation/install"
trusted "$installer" file
exec /usr/bin/python3 -I -B "$installer" install "$release"
