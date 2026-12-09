function field(pattern, value) {
    if (!match($0, pattern)) return ""
    value = substr($0, RSTART, RLENGTH)
    sub(/.*:[[:space:]]*"?/, "", value)
    sub(/"$/, "", value)
    return value
}
function method(value) {
    return value ~ /^(GET|HEAD|POST|OPTIONS|PUT|PATCH|DELETE|CONNECT|TRACE)$/ ? value : "OTHER"
}

$1 == "UNINET_ACCESS" && NF == 5 && length($2) == 32 && $2 ~ /^[a-f0-9]+$/ &&
    $4 ~ /^[1-5][0-9][0-9]$/ && $5 ~ /^[0-9]+\.[0-9]+$/ {
    printf "{\"event\":\"http_access\",\"request_id\":\"%s\",\"method\":\"%s\",\"status\":%s,\"seconds\":%s}\n", \
        $2, method($3), $4, $5
    fflush()
    next
}
/^\{"transaction":/ {
    request_id = field("\"unique_id\":[[:space:]]*\"[0-9]+(\\.[0-9]+)?\"")
    status = field("\"http_code\":[[:space:]]*[1-5][0-9][0-9]")
    verb = method(field("\"method\":[[:space:]]*\"[A-Z]+\""))
    rules = ""
    rest = $0
    while (match(rest, /"ruleId":[[:space:]]*"[0-9]+"/)) {
        rule = substr(rest, RSTART, RLENGTH)
        rest = substr(rest, RSTART + RLENGTH)
        gsub(/[^0-9]/, "", rule)
        if (length(rule) <= 9) rules = rules (rules ? "," : "") "\"" rule "\""
    }
    printf "{\"event\":\"waf_audit\",\"request_id\":\"%s\",\"method\":\"%s\",\"status\":%s,\"rules\":[%s]}\n", \
        request_id, verb, status ? status : "null", rules
    fflush()
    next
}
/Configuration complete; ready for start up/ {
    print "{\"event\":\"nginx_startup\"}"
    fflush()
    next
}
/\[(warn|error|crit|alert|emerg)\]/ {
    print "{\"event\":\"nginx_diagnostic\"}"
    fflush()
}
