import { mount } from 'svelte';
import App from './App.svelte';
import './base.css';
import { reportErrors } from './lib/bridge.ts';

reportErrors();
mount(App, { target: document.getElementById('root')! });
