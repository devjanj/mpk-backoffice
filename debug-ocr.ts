import { Client } from 'ssh2';

const conn = new Client();
const host = '209.38.167.154';
const username = 'root';
const password = 'janeKjaneK12.';

conn.on('ready', () => {
    console.log('SSH Ready. Checking PM2 Logs...');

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
        await runCommand('pm2 logs mpk-api --lines 50 --nostream');
        conn.end();
    }
    
    runAll();

}).connect({ host, port: 22, username, password });
