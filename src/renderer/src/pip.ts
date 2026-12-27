import { mount } from 'svelte';
import Pip from './Pip.svelte';
import './base.css';
import { reportErrors } from './lib/bridge.ts';

reportErrors();
mount(Pip, { target: document.getElementById('root')! });
