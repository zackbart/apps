#ifndef DEADBOLT_BRIDGE_H
#define DEADBOLT_BRIDGE_H

char *deadbolt_start(const char *data_dir, const char *runtime_dir, const char *state_dir);
char *deadbolt_exit_reason(void);
char *deadbolt_pairing_code(void);
void deadbolt_free(char *message);
unsigned int deadbolt_protocol_version(void);

#endif
