#!/usr/bin/env bash
# Heurística: chamadas mutáveis de Carbon sobre variáveis sem ->copy() antes.
cd "${1:-/root/orvya-php/backend/app}"
grep -rnE '\$[A-Za-z_]+(->[A-Za-z_]+)?->(add|sub)(Days?|Months?|Minutes?|Hours?|Seconds?|Years?|Weeks?|MonthsNoOverflow|Milliseconds?)\(|\$[A-Za-z_]+(->[A-Za-z_]+)?->(startOf|endOf)[A-Za-z]*\(|\$[A-Za-z_]+(->[A-Za-z_]+)?->(setTimezone|setTime|setDate|modify|setDay|tz|utc)\(' --include=*.php . \
 | grep -v -- '->copy()->' | grep -vE 'Carbon::(now|parse|today|instance|create)[^;]*->(add|sub|startOf|endOf|setTimezone|utc)' | grep -vE '\$(query|q|b|builder|sub|rows|this->query)->' 
