import { Client } from 'ssh2';

const conn = new Client();
const host = '209.38.167.154';
const username = 'root';
const password = 'janeKjaneK12.';

conn.on('ready', () => {
    console.log('SSH Ready. Patching Express CORS...');

    const putFile = (local: string, remote: string) => {
        return new Promise((resolve, reject) => {
            conn.sftp((err, sftp) => {
                if (err) return reject(err);
                console.log(`Uploading ${local} to ${remote}...`);
                sftp.fastPut(local, remote, (err) => {
                    if (err) {
                        console.error(`Failed to copy ${local}`, err);
                        resolve(false);
                    } else {
                        console.log(`Successfully copied ${local}`);
                        resolve(true);
                    }
                });
            });
        });
    }

    const runCommand = (cmd: string) => {
        return new Promise((resolve) => {
            console.log(`\n--- Running: ${cmd} ---`);
            conn.exec(cmd, (err, stream) => {
                if (err) throw err;
                stream.on('close', (code: any) => resolve(code))
                    .on('data', (data: any) => process.stdout.write(data))
                    .stderr.on('data', (data: any) => process.stderr.write(data));
            });
        });
    }

    const runAll = async () => {
        await putFile('/Users/janjagodnik/Documents/GitHub/mpk-backoffice/server.ts', '/root/mpk-backoffice/server.ts');
        await runCommand('pm2 delete mpk-api || true');
        await runCommand('cd /root/mpk-backoffice && pm2 start "npx tsx server.ts" --name mpk-api');
        await runCommand('pm2 save');
        await runCommand('pm2 status');

        console.log("CORS Patch Applied!");
        conn.end();
    }

    runAll();

}).connect({ host, port: 22, username, password });
