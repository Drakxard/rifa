import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir:'tests/ui',fullyParallel:false,workers:1,retries:0,
  use:{baseURL:'http://127.0.0.1:5173',channel:'chrome',viewport:{width:393,height:852},locale:'es-AR',trace:'retain-on-failure'},
  webServer:{command:'npm run dev -- --port 5173',url:'http://127.0.0.1:5173',reuseExistingServer:!process.env.CI},
  reporter:[['list']],timeout:30000,
});
