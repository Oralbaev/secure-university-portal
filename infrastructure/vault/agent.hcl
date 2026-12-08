vault {
  address = "https://vault:8200"
  ca_cert = "/ca/ca.crt"
}

auto_auth {
  method "approle" {
    config = {
      role_id_file_path                   = "/approle/role-id"
      secret_id_file_path                 = "/approle/secret-id"
      remove_secret_id_file_after_reading = false
    }
  }
}

template_config {
  static_secret_render_interval = "1m"
  exit_on_retry_failure         = true
}

template {
  source               = "/etc/vault/backend.ctmpl"
  destination          = "/run/vault/backend.json"
  error_on_missing_key = true
  perms                = "0440"
  backup               = false
}
