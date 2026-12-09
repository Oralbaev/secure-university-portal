path "secret/data/university-portal/backend" {
  capabilities = ["read"]
}

# The Agent can inspect and renew only its own short-lived token.
path "auth/token/lookup-self" {
  capabilities = ["read"]
}

path "auth/token/renew-self" {
  capabilities = ["update"]
}
